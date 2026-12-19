import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { getGateDigest } from '../scripts/git-ledger.mjs'
import { runGate, statusContext } from '../scripts/pr-gate/gate.mjs'
import { digest, makeManifest } from '../scripts/pr-gate/manifest.mjs'
import { forProvider, makeBatches } from '../scripts/pr-gate/batches.mjs'
import { verifyPage } from '../scripts/pr-gate/main.mjs'
import { assess, preflightReviewers, reviewPolicyId, runReviewer, targetDigest } from '../scripts/pr-gate/review.mjs'

const base = 'a'.repeat(40)
const head = 'b'.repeat(40)
const merge = 'c'.repeat(40)
const other = 'd'.repeat(40)
const repo = { full_name: 'TokenPeak/peak-app' }
const workflow = readFileSync(new URL('../.github/workflows/verify.yml', import.meta.url), 'utf8')
const scripts = {
  check: 'npm run build',
  build: 'npm run check:source && tsc -b && vite build && npm run check:dist',
  'check:source': 'npm run lint && npm test && npm run check:privacy && npm run check:assets && npm run check:docs',
  test: 'node --test tests/*.test.mjs',
  lint: 'eslint .',
  'check:privacy': 'node scripts/check-privacy.mjs',
  'check:assets': 'node scripts/check-assets.mjs',
  'check:docs': 'node scripts/check-docs.mjs',
  'check:dist': 'node scripts/check-assets.mjs --dist',
}
const historyPath = '/actions/workflows/verify.yml/runs?event=pull_request&head_sha=' + head + '&per_page=100'
const issue = { file: 1, line: 2, severity: 'P1', category: 'wallet' }

function output(provider, report) {
  const stdout = provider === 'claude'
    ? JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: report })
    : [
        { type: 'thread.started' }, { type: 'turn.started' },
        { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(report) } },
        { type: 'turn.completed' },
      ].map(item => JSON.stringify(item)).join('\n')
  return { code: 0, signal: null, timedOut: false, stdout }
}

function fileResponse(value) {
  return { type: 'file', encoding: 'base64', size: Buffer.byteLength(value), content: Buffer.from(value).toString('base64') }
}

const baseTree = '1'.repeat(40)
const mergeTree = '2'.repeat(40)
const oldTreePath = '/git/trees/' + baseTree + '?recursive=1'
const newTreePath = '/git/trees/' + mergeTree + '?recursive=1'
const statusPath = '/commits/' + merge + '/statuses?per_page=100'
const pagePath = page => '/pulls/7/files?per_page=100&page=' + page

function gitFile(data, tree, path, text) {
  const bytes = Buffer.from(text)
  const sha = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
  tree.push({ path, sha, type: 'blob', mode: '100644', size: bytes.length })
  data['/git/blobs/' + sha] = { ...fileResponse(bytes), sha }
  return sha
}

function changes(count, padding = 0) {
  return Array.from({ length: count }, (_, index) => ({
    filename: 'src/example-' + index + '.ts',
    after: 'new' + index + 'x'.repeat(padding) + '\n',
  }))
}

function fixture(specs = changes(1)) {
  const pr = {
    number: 7, state: 'open', draft: false, mergeable: true, merge_commit_sha: merge,
    head: { repo, ref: 'dev', sha: head }, base: { repo, ref: 'main', sha: base },
    changed_files: 1, additions: 1, deletions: 1,
  }
  const run = {
    name: 'Verify Peak', path: '.github/workflows/verify.yml', display_title: 'peak-pr-7-' + merge,
    event: 'pull_request', head_branch: 'dev', head_repository: repo, repository: repo,
    id: 13, run_number: 8, run_attempt: 2, head_sha: head, workflow_id: 3,
    status: 'completed', conclusion: 'success',
    pull_requests: [{ number: 7, base: { sha: base }, head: { sha: head } }],
  }
  const jobs = [24, 26].map(version => ({
    head_sha: head, id: 1000 + version, name: 'verify (' + version + ')', status: 'completed', conclusion: 'success', run_id: 13, run_attempt: 2,
    steps: ['Run npm ci --no-audit --no-fund', 'Run npm run check', 'Run node --test tests/integration/release.test.mjs'].map(name =>
      ({ name, status: 'completed', conclusion: 'success' })),
  }))
  const data = {
    '/pulls/7': pr,
    [statusPath]: [],
    [oldTreePath]: { sha: baseTree, truncated: false, tree: [] },
    [newTreePath]: { sha: mergeTree, truncated: false, tree: [] },
    ['/git/commits/' + base]: { sha: base, tree: { sha: baseTree } },
    ['/git/commits/' + head]: { sha: head, tree: { sha: mergeTree } },
    '/git/ref/heads/main': { object: { sha: base } },
    '/git/ref/heads/dev': { object: { sha: head } },
    ['/git/commits/' + merge]: { sha: merge, tree: { sha: mergeTree }, parents: [{ sha: base }, { sha: head }] },
    '/actions/runs/13': run,
    '/actions/workflows/verify.yml': { id: 3, path: run.path, state: 'active' },
    [historyPath]:
      { total_count: 1, workflow_runs: [run] },
    '/actions/runs/13/attempts/2/jobs': { total_count: 2, jobs },
    ['/contents/.github/workflows/verify.yml?ref=' + merge]: fileResponse(workflow),
    ['/contents/package.json?ref=' + merge]: fileResponse(JSON.stringify({ scripts })),
  }
  const files = specs.map(({ filename, previous, before = 'old\n', after = 'new\n', patch }) => {
    const left = before === null ? null : gitFile(data, data[oldTreePath].tree, previous ?? filename, before)
    const right = after === null ? null : gitFile(data, data[newTreePath].tree, filename, after)
    const oldLines = before === null ? [] : before.split('\n').slice(0, -1)
    const newLines = after === null ? [] : after.split('\n').slice(0, -1)
    const range = lines => (lines.length ? '1,' : '0,') + lines.length
    return {
      filename, previous_filename: previous, sha: right ?? left,
      status: previous ? 'renamed' : !left ? 'added' : !right ? 'removed' : 'modified',
      additions: newLines.length, deletions: oldLines.length,
      patch: patch ?? [
        '@@ -' + range(oldLines) + ' +' + range(newLines) + ' @@',
        ...oldLines.map(line => '-' + line), ...newLines.map(line => '+' + line),
      ].join('\n'),
    }
  })
  pr.changed_files = files.length
  pr.additions = files.reduce((sum, file) => sum + file.additions, 0)
  pr.deletions = files.reduce((sum, file) => sum + file.deletions, 0)
  for (let i = 0; i < files.length; i += 100) data[pagePath(i / 100 + 1)] = files.slice(i, i + 100)
  const input = { id: 'offline', first: 1, count: 1 }
  const report = { verdict: 'PASS', reviewId: input.id, complete: true, reviewedFiles: [1], findings: [] }
  const reports = { codex: structuredClone(report), claude: structuredClone(report) }
  const calls = []
  const states = []
  const logs = []
  const requests = []
  let nextStatus = 40
  const options = {
    run: structuredClone(run), base, expectedDigest: digest(workflow), getPolicyId: () => digest('synthetic-review-policy'),
    get(path) {
      assert.ok(Object.hasOwn(data, path))
      return structuredClone(data[path])
    },
    async review(provider, request) {
      const payload = JSON.parse(request.data)
      assert.equal(payload.version.merge, merge)
      assert.equal(request.id, digest(provider + '\n' + request.data))
      calls.push(provider)
      requests.push({ provider, request, payload })
      const result = { ...reports[provider] }
      if (result.reviewId === input.id) result.reviewId = request.id
      if (files.length > 1) result.reviewedFiles = payload.files.map(file => file.index)
      return output(provider, result)
    },
    async publish(sha, state) {
      assert.equal(sha, merge)
      states.push(state)
      const id = ++nextStatus
      data[statusPath].unshift({ id, state, context: statusContext, creator: { type: 'Bot', id: 7 } })
      return id
    },
    log: message => logs.push(message),
  }
  return { options, run, data, jobs, pr, files, reports, states, calls, logs, input, requests }
}

test('only both explicit passes with exact CI evidence authorize the current test merge', async () => {
  const f = fixture()
  f.reports.claude.findings.push({ ...issue, severity: 'P2' })
  assert.equal(await runGate(f.options), 'success')
  assert.deepEqual(f.states, ['pending', 'success'])
  assert.deepEqual(f.calls, ['codex', 'claude'])
  assert.ok(f.logs.includes('claude P2 wallet file #1 line 2'))
})

test('in-progress CI only publishes pending and does not spend model credits', async () => {
  const f = fixture()
  for (const run of [f.run, f.options.run]) Object.assign(run, { status: 'in_progress', conclusion: null })
  assert.equal(await runGate(f.options), 'pending')
  assert.deepEqual(f.states, ['pending'])
  assert.deepEqual(f.calls, [])
})

for (const provider of ['codex', 'claude']) {
  for (const [name, change] of Object.entries({
    'explicit rejection': { verdict: 'BLOCK' },
    'P0 even with PASS': { findings: [{ ...issue, severity: 'P0' }] },
    'P1 even with PASS': { findings: [issue] },
    'no verdict': { verdict: undefined },
    'no completion': { complete: false },
    'partial verdict': { verdict: 'INCOMPLETE' },
    'another patch': { reviewId: other },
    'missing coverage': { reviewedFiles: [] },
    'unknown severity': { findings: [{ ...issue, severity: 'warning' }] },
    'unknown field': { blockers: ['inconsistent'] },
    'null findings': { findings: null },
    'wrong type': { complete: 'true' },
  })) {
    test(provider + ' blocks on ' + name, async () => {
      const f = fixture()
      Object.assign(f.reports[provider], change)
      await assert.rejects(runGate(f.options))
      const rejected = name === 'explicit rejection' || name.startsWith('P')
      assert.deepEqual(f.states, ['pending', rejected ? 'failure' : 'error'])
    })
  }

  test(provider + ' unavailable cannot be replaced by the other reviewer', async () => {
    const f = fixture()
    const review = f.options.review
    f.options.review = (name, request) => {
      if (name === provider) throw new Error('offline')
      return review(name, request)
    }
    await assert.rejects(runGate(f.options), /unavailable/)
    assert.deepEqual(f.states, ['pending', 'error'])
    assert.throws(() => runReviewer(provider, f.input, '', ''), /unavailable/)
  })

  test(provider + ' rejects nonzero exit, timeout, cancellation and invalid output', () => {
    const { reports, input } = fixture()
    const result = output(provider, reports[provider])
    for (const change of [{ code: 1 }, { timedOut: true }, { signal: 'SIGTERM' }, { stdout: '' },
      { stdout: 'PASS' }, { stdout: '{"verdict":"PASS"}' }]) {
      assert.throws(() => assess(provider, { ...result, ...change }, input))
    }
  })
}

test('Claude error with success subtype, missing structured output and truncation never pass', () => {
  const { reports, input } = fixture()
  const result = output('claude', reports.claude)
  for (const change of [{ is_error: true }, { structured_output: undefined }, { stop_reason: 'max_tokens' },
    { subtype: 'error_max_turns' }, { is_error: undefined }]) {
    const stdout = JSON.stringify({ ...JSON.parse(result.stdout), ...change })
    assert.throws(() => assess('claude', { ...result, stdout }, input))
  }
})

test('Codex must finish a single turn without errors, tool execution or trailing events', () => {
  const { reports, input } = fixture()
  const result = output('codex', reports.codex)
  const lines = result.stdout.split('\n')
  for (const stdout of [lines.slice(0, -1).join('\n'), result.stdout + '\n{"type":"turn.failed"}',
    [...lines.slice(0, 2), lines[2].replace('PASS', 'BLOCK'), ...lines.slice(2)].join('\n'),
    result.stdout.replace('turn.completed', 'turn.failed'), result.stdout.replace('agent_message', 'command_execution'),
    [...lines.slice(0, 2), '{"type":"error"}', ...lines.slice(2)].join('\n')]) {
    assert.throws(() => assess('codex', { ...result, stdout }, input))
  }
})

for (const [name, change] of Object.entries({
  'wrong repository': f => { f.pr.head.repo = { full_name: 'another/peak-app' } },
  'wrong source': f => { f.pr.head.ref = 'feature' },
  'wrong target': f => { f.pr.base.ref = 'dev' },
  'draft PR': f => { f.pr.draft = true },
  'closed PR': f => { f.pr.state = 'closed' },
  'mergeability not known': f => { f.pr.mergeable = null },
  'other workflow ID': f => { f.run.workflow_id++ },
  'wrong workflow file': f => { f.options.run.path = '.github/workflows/other.yml' },
  'push CI': f => { f.options.run.event = 'push' },
  'missing run-name': f => { f.options.run.display_title = 'dev into main' },
  'new CI attempt': f => { f.run.run_attempt++ },
  'unrelated PR number': f => { f.run.pull_requests = [] },
  'incomplete history': f => { f.data[historyPath].total_count++ },
  'changed base': f => { f.data['/git/ref/heads/main'].object.sha = other },
  'changed head': f => { f.data['/git/ref/heads/dev'].object.sha = other },
  'stale merge': f => { f.pr.merge_commit_sha = other },
  'wrong parents': f => { f.data['/git/commits/' + merge].parents[1].sha = other },
  'no jobs': f => { f.jobs.length = 0 },
  'duplicate Node 24': f => { f.jobs[1].name = 'verify (24)' },
  'mixed attempts': f => { f.jobs[1].run_attempt-- },
  'skipped release integration': f => { f.jobs[1].steps[2].conclusion = 'skipped' },
  'skipped test step': f => { f.jobs[0].steps[1].conclusion = 'skipped' },
  'unapproved CI definition': f => { f.options.expectedDigest = undefined },
  'missing application checks': f => { f.data['/contents/package.json?ref=' + merge] = fileResponse('{"scripts":{}}') },
  'extra installation hook': f => {
    f.data['/contents/package.json?ref=' + merge] = fileResponse(JSON.stringify({ scripts: { ...scripts, postinstall: 'x' } }))
  },
  'new run for this exact PR snapshot': f => {
    f.data[historyPath].total_count++
    f.data[historyPath].workflow_runs.push({ ...f.run, id: 18, run_number: 10 })
  },
  'test replaced with no-op': f => {
    f.data['/contents/package.json?ref=' + merge] = fileResponse(JSON.stringify({ scripts: { ...scripts, test: 'true' } }))
  },
  'missing patch': f => { delete f.files[0].patch },
  'missing file': f => { f.pr.changed_files++ },
  'truncated diff': f => { f.files[0].additions++ },
  'wrong change totals': f => { f.pr.deletions++ },
  'sensitive path': f => { f.files[0].filename = 'private/.env.local' },
  'oversized patch': f => { f.files[0].patch += 'x'.repeat(96000) },
  ...Object.fromEntries(['cancelled', 'failure', 'neutral', 'skipped', 'timed_out', null].map(status =>
    ['CI conclusion ' + status, f => { f.jobs[1].conclusion = status }])),
})) {
  test('no approval or model call for ' + name, async () => {
    const f = fixture()
    change(f)
    await assert.rejects(runGate(f.options))
    assert.equal(f.states.includes('success'), false)
    assert.deepEqual(f.calls, [])
  })
}

test('unrelated PR sharing the same head does not supersede this run', async () => {
  const f = fixture()
  f.data[historyPath].total_count++
  f.data[historyPath].workflow_runs.push({ ...f.run, id: 16, run_number: 10, display_title: 'another PR' })
  assert.equal(await runGate(f.options), 'success')
})

test('workflow outage after identifying the merge leaves the App status pending', async () => {
  const f = fixture()
  delete f.data[historyPath]
  await assert.rejects(runGate(f.options))
  assert.deepEqual(f.states, ['pending'])
  assert.deepEqual(f.calls, [])
})

test('a live change during either review invalidates both reports', async () => {
  for (const change of [
    f => { f.data['/git/ref/heads/main'].object.sha = other },
    f => { f.data['/git/ref/heads/dev'].object.sha = other },
    f => { f.run.run_attempt++ },
    f => { f.pr.merge_commit_sha = other },
    f => { f.pr.state = 'closed' },
  ]) {
    const f = fixture()
    const review = f.options.review
    f.options.review = (name, input) => {
      if (name === 'claude') change(f)
      return review(name, input)
    }
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.states, ['pending'])
  }
})

test('publishing failure never produces a local pass', async () => {
  const f = fixture()
  f.options.publish = async () => { throw new Error('status outage') }
  await assert.rejects(runGate(f.options), /status outage/)
  assert.deepEqual(f.calls, [])
})

test('trusted workflow uses only default branch code and a read-only GitHub token', () => {
  const text = readFileSync(new URL('../.github/workflows/main-gate.yml', import.meta.url), 'utf8')
  assert.ok(text.includes('workflow_run:\n    workflows: ["Verify Peak"]'))
  assert.match(text, /ref: \$\{\{ github\.sha \}\}/)
  assert.match(text, /persist-credentials: false/)
  assert.match(text, /environment: peak-main-review/)
  assert.match(text, /types: \[requested, in_progress, completed\]/)
  assert.match(text, /'review' \|\| 'invalidate'/)
  assert.match(text, /statuses: read/)
  assert.doesNotMatch(text, /pull_request_target:|: write|continue-on-error|download-artifact|npm ci/)
  for (const [, ref] of text.matchAll(/uses: \S+@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/)
})

test('201 files use three complete pages, seven dual reviews and two synthesis passes', async () => {
  const f = fixture(changes(201, 800))
  assert.equal(await runGate(f.options), 'success')
  assert.deepEqual(f.states, ['pending', 'success'])
  assert.equal(f.requests.length, 16)
  assert.equal(new Set(f.requests.map(item => item.request.id)).size, 16)
  assert.equal(new Set(f.requests.map(item => item.payload.manifestId)).size, 1)
  for (const provider of ['codex', 'claude']) {
    const sent = f.requests.filter(item => item.provider === provider)
    const patches = sent.slice(0, -1)
    const summary = sent.at(-1).payload
    assert.ok(patches.every(({ payload }) => payload.phase === 'patches' && payload.total === 7))
    const files = patches.flatMap(item => item.payload.files)
    assert.deepEqual(files.map(file => file.content), f.files.map(file => file.patch))
    assert.deepEqual(files.map(file => file.to), f.files.map(file => file.sha))
    assert.deepEqual(files.map(file => file.index), Array.from({ length: 201 }, (_, i) => i + 1))
    assert.equal(summary.phase, 'cross-batch')
    assert.equal(summary.files.length, 201)
    assert.equal(summary.receipts.length, 7)
    assert.ok(summary.receipts.every(pair => pair.report.provider === provider && pair.report.passed))
    assert.ok(summary.receipts.every(pair => !Object.hasOwn(pair, 'reports')))
    assert.deepEqual(summary.version.evidence.jobs, [['verify (24)', 1024], ['verify (26)', 1026]])
    assert.equal(summary.version.evidence.workflowDigest, digest(workflow))
    assert.equal(summary.version.attempt, 2)
    assert.equal(summary.version.pendingId, 41)
    assert.ok(sent.every(item => Buffer.byteLength(item.request.data) <= 96000))
  }
})

test('UTF-8 byte limits split whole patches even below the file limit', async () => {
  const f = fixture(changes(3).map(item => ({ ...item, after: '字'.repeat(17500) + '\n' })))
  assert.equal(await runGate(f.options), 'success')
  assert.equal(f.requests.length, 8)
  assert.ok(f.requests.slice(0, 6).every(item => item.payload.files.length === 1))
})

test('binding covers provider, source and controller attempts, and changes in a different batch', async () => {
  async function first(f, pendingId) {
    const manifest = await makeManifest(f.pr, f.run, pendingId, f.options.get)
    return makeBatches(manifest)[0]
  }
  const f = fixture(changes(33))
  const batch = await first(f, 1)
  const original = forProvider('codex', batch).id
  assert.notEqual(original, forProvider('claude', batch).id)
  assert.notEqual(original, forProvider('codex', await first(f, 2)).id)
  f.run.run_attempt++
  assert.notEqual(original, forProvider('codex', await first(f, 1)).id)
  const next = changes(33)
  next[32].after = 'unrelated change\n'
  assert.notEqual(original, forProvider('codex', await first(fixture(next), 1)).id)
})

for (const [scenario, change] of Object.entries({
  'missing second page': f => { delete f.data[pagePath(2)] },
  'short first page': f => { f.data[pagePath(1)].pop() },
  'duplicate across pages': f => { f.data[pagePath(2)][0] = f.files[0] },
  'extra record': f => { f.data[pagePath(2)].push(f.files[0]) },
  'truncated Git tree': f => { f.data[newTreePath].truncated = true },
  'missing merge file': f => { f.data[newTreePath].tree.pop() },
  'unlisted path': f => { gitFile(f.data, f.data[newTreePath].tree, 'hidden.ts', 'unknown\n') },
  'symlink': f => { f.data[newTreePath].tree.at(-1).mode = '120000' },
  'another head tree': f => { f.data['/git/commits/' + head].tree.sha = other },
  'wrong blob ID': f => { f.files.at(-1).sha = other },
  'tampered blob': f => { f.data['/git/blobs/' + f.files.at(-1).sha].content = 'YWJj' },
  'missing last patch': f => { delete f.files.at(-1).patch },
  'equal counts with different content': f => { f.files.at(-1).patch = '@@ -1 +1 @@\n-old\n+fraud' },
  'broken hunk offsets': f => { f.files.at(-1).patch = '@@ -2 +2 @@\n-old\n+new100' },
  'unsafe final path': f => { f.files.at(-1).filename = '.env.local' },
})) {
  test('preflight rejects ' + scenario + ' before either provider runs', async () => {
    const f = fixture(changes(101))
    change(f)
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.states, ['pending', 'error'])
    assert.deepEqual(f.calls, [])
  })
}

for (const [scenario, specs] of [
  ['over 300 files', changes(301)],
  ['more than twelve batches', changes(13, 50000)],
  ['one file too big including metadata', changes(1, 95800)],
  ['one blob too large', changes(1, 512001)],
  ['no files', []],
]) {
  test('no truncated review for ' + scenario, async () => {
    const f = fixture(specs)
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.states, ['pending', 'error'])
  })
}

test('added, deleted, renamed and multi-hunk files preserve both versions', async () => {
  const f = fixture([
    { filename: 'new.ts', before: null },
    { filename: 'gone.ts', after: null },
    { filename: 'kept.ts', previous: 'previous.ts' },
    { filename: 'two.ts', before: 'a\nb\nc\nd\ne\n', after: 'x\nb\nc\nd\ny\n',
      patch: '@@ -1 +1 @@\n-a\n+x\n@@ -5 +5 @@\n-e\n+y' },
  ])
  f.files[3].additions = f.files[3].deletions = 2
  f.pr.additions -= 3
  f.pr.deletions -= 3
  assert.equal(await runGate(f.options), 'success')
  const files = f.requests[0].payload.files
  assert.equal(files[0].from, null)
  assert.equal(files[1].to, null)
  assert.equal(files[2].previous, 'previous.ts')
  assert.equal(files[3].content, f.files[3].patch)
})

test('template uses only normalized public settings on both sides of the change', async () => {
  const f = fixture([{ filename: '.env.example',
    before: 'VITE_APP_URL=\n',
    after: '# VITE_TON_NETWORK\nVITE_APP_URL=https://peak.example.com\nVITE_TON_NETWORK=testnet\n' }])
  assert.equal(await runGate(f.options), 'success')
  for (const { request, payload } of f.requests) {
    assert.doesNotMatch(request.data, /https:|VITE_TON_NETWORK=|# VITE/)
    assert.deepEqual(payload.files[0].content, {
      before: [{ key: 'VITE_APP_URL', default: 'empty' }],
      after: ['network-selector', { key: 'VITE_APP_URL', default: 'example-https-origin' },
        { key: 'VITE_TON_NETWORK', default: 'testnet' }],
    })
  }
})

const template = { filename: '.env.example', before: 'VITE_APP_URL=\n' }
for (const [scenario, file] of [
  ['raster image', { filename: 'public/logo.png' }],
  ['deleted ICO', { filename: 'public/x.ico', after: null }],
  ['renamed image', { previous: 'logo.jpg', filename: 'src/file.ts' }],
  ['unknown binary', { filename: 'asset.bin' }],
  ['disguised binary', { filename: 'src/file.ts', after: 'x\0y\n' }],
  ['active SVG', { filename: 'logo.svg', after: '<svg onload="alert()"></svg>\n' }],
  ['remote SVG', { filename: 'logo.svg', after: '<svg><use href="https://example.com"/></svg>\n' }],
  ['sensitive old path', { filename: 'src/file.ts', previous: '.env.local' }],
  ['nested template', { filename: 'src/.env.example' }],
  ['unsafe old value', { ...template, before: 'VITE_APP_URL=not-public\n', after: 'VITE_APP_URL=\n' }],
  ['unknown template key', { ...template, after: 'VITE_PRIVATE_VALUE=not-public\n' }],
  ['unapproved comment', { ...template, after: '# not-public\nVITE_APP_URL=\n' }],
  ['interpolation', { ...template, after: 'VITE_APP_URL=$UNTRUSTED\n' }],
  ['invalid network', { ...template, after: 'VITE_TON_NETWORK=other\n' }],
  ['duplicate key', { ...template, after: 'VITE_APP_URL=\nVITE_APP_URL=\n' }],
  ['sensitive assignment', { filename: 'src/file.ts', after: 'password' + ' = "not-public"\n' }],
]) {
  test(scenario + ' blocks the whole PR and never forwards raw material', async () => {
    const f = fixture([...changes(33), file])
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.states, ['pending', 'error'])
    assert.doesNotMatch(f.logs.join(' '), /not-public|UNTRUSTED/)
  })
}

for (const [scenario, amend] of Object.entries({
  'missing response': () => undefined,
  'timed out': result => ({ ...result, timedOut: true }),
  'replayed first batch': (result, first) => first,
  'other provider result': (result, first, codex) => codex,
  'missing file': result => editClaude(result, { reviewedFiles: [33] }),
  'duplicate index': result => editClaude(result, { reviewedFiles: [33, 33] }),
  'prior batch indexes': result => editClaude(result, { reviewedFiles: [1, 2] }),
  'incomplete': result => editClaude(result, { complete: false }),
  'blocking': result => editClaude(result, { verdict: 'BLOCK' }),
  'unknown summary': result => editClaude(result, { verdict: 'INCOMPLETE' }),
})) {
  test('second batch fails closed on ' + scenario, async () => {
    const f = fixture(changes(34))
    const review = f.options.review
    let first
    let codex
    f.options.review = async (name, input) => {
      const result = await review(name, input)
      if (name === 'codex') codex = result
      else if (input.first === 1) first = result
      else return amend(result, first, codex)
      return result
    }
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.states, ['pending', scenario === 'blocking' ? 'failure' : 'error'])
    assert.deepEqual(f.calls, ['codex', 'claude', 'codex', 'claude'])
  })
}

function editClaude(result, change) {
  const body = JSON.parse(result.stdout)
  Object.assign(body.structured_output, change)
  return { ...result, stdout: JSON.stringify(body) }
}

test('all batches pass but one final cross-batch review blocks', async () => {
  const f = fixture(changes(34))
  const review = f.options.review
  f.options.review = async (provider, request) => {
    const result = await review(provider, request)
    return provider === 'claude' && request.phase === 'cross-batch'
      ? editClaude(result, { findings: [issue] }) : result
  }
  await assert.rejects(runGate(f.options))
  assert.equal(f.calls.length, 6)
  assert.deepEqual(f.states, ['pending', 'failure'])
})

function seedStatus(f, id, state) {
  f.data[statusPath].unshift({ id, state, context: statusContext, creator: { type: 'Bot', id: 7 } })
}

test('an early request invalidates an existing success even if CI has moved to in_progress', async () => {
  const f = fixture()
  seedStatus(f, 39, 'success')
  Object.assign(f.options.run, { status: 'queued', conclusion: null })
  Object.assign(f.run, { status: 'in_progress', conclusion: null })
  assert.equal(await runGate(f.options), 'pending')
  assert.equal(f.data[statusPath][0].state, 'pending')
  assert.deepEqual(f.calls, [])
})

test('a late event for a different older run ID never overwrites a newer green', async () => {
  const f = fixture()
  seedStatus(f, 39, 'success')
  const history = f.data[historyPath]
  history.total_count++
  history.workflow_runs.push({ ...f.run, id: 15, run_number: 10 })
  await assert.rejects(runGate(f.options), /Superseded/)
  assert.deepEqual(f.states, [])
  assert.deepEqual(f.calls, [])
})

test('a second controller on the same CI attempt supersedes the first before its next batch', async () => {
  const f = fixture(changes(33))
  const review = f.options.review
  f.options.review = async (name, input) => {
    const result = await review(name, input)
    if (name === 'claude') seedStatus(f, 100, 'pending')
    return result
  }
  await assert.rejects(runGate(f.options), /replaced/)
  assert.deepEqual(f.states, ['pending'])
  assert.deepEqual(f.calls, ['codex', 'claude'])
})

test('an older PASS cannot be reused for the same SHA on a new pending status', async () => {
  const f = fixture()
  f.reports.claude.verdict = 'BLOCK'
  await assert.rejects(runGate(f.options), /blocked/)
  f.reports.claude.verdict = 'PASS'
  const old = f.requests[0].request
  const review = f.options.review
  f.options.review = (name, request) => review(name, name === 'codex' ? old : request)
  await assert.rejects(runGate(f.options), /unavailable/)
  assert.deepEqual(f.states, ['pending', 'failure', 'pending', 'error'])
})

test('an observed CI rerun during success publication triggers compensating error', async () => {
  const f = fixture()
  const publish = f.options.publish
  f.options.publish = async (sha, state) => {
    const id = await publish(sha, state)
    if (state === 'success') f.run.run_attempt++
    return id
  }
  await assert.rejects(runGate(f.options), /Superseded/)
  assert.deepEqual(f.states, ['pending', 'success', 'error'])
})

test('stale API reads of our own pending after success trigger revocation', async () => {
  const f = fixture()
  const get = f.options.get
  f.options.get = path => {
    const result = get(path)
    if (path === statusPath && result[0]?.state === 'success') return result.slice(1)
    return result
  }
  await assert.rejects(runGate(f.options))
  assert.deepEqual(f.states, ['pending', 'success', 'error'])
})

test('lost success POST response is treated as potentially delivered and revoked', async () => {
  const f = fixture()
  const publish = f.options.publish
  f.options.publish = async (sha, state) => {
    const id = await publish(sha, state)
    if (state === 'success') throw new Error('lost reply')
    return id
  }
  await assert.rejects(runGate(f.options), /lost reply/)
  assert.deepEqual(f.states, ['pending', 'success', 'error'])
})

test('never overwrite a newly observed pending marker during compensation', async () => {
  const f = fixture()
  const publish = f.options.publish
  f.options.publish = async (sha, state) => {
    const id = await publish(sha, state)
    if (state === 'success') seedStatus(f, 100, 'pending')
    return id
  }
  await assert.rejects(runGate(f.options), /replaced/)
  assert.equal(f.data[statusPath][0].id, 100)
  assert.equal(f.data[statusPath][0].state, 'pending')
})

test('counterexample: inability to publish pending leaves previous same-SHA success visible', async () => {
  const f = fixture()
  seedStatus(f, 39, 'success')
  f.options.publish = async () => { throw new Error('offline') }
  await assert.rejects(runGate(f.options), /offline/)
  assert.equal(f.data[statusPath][0].state, 'success')
  assert.deepEqual(f.calls, [])
})

test('counterexample: a failure to revoke after a raced POST can leave success visible', async () => {
  const f = fixture()
  const publish = f.options.publish
  f.options.publish = async (sha, state) => {
    if (state === 'error') throw new Error('revocation unavailable')
    if (state === 'success') f.run.run_attempt++
    return publish(sha, state)
  }
  await assert.rejects(runGate(f.options), /revocation unavailable/)
  assert.equal(f.data[statusPath][0].state, 'success')
})

test('the configured 300-file boundary reviews both models for every file', async () => {
  const f = fixture(changes(300))
  assert.equal(await runGate(f.options), 'success')
  assert.equal(f.requests.length, 22)
  assert.equal(f.requests.at(-1).payload.files.at(-1).index, 300)
})

test('even the final inventory must fit, with no hidden path truncation', async () => {
  const f = fixture(changes(201).map((item, index) => ({
    ...item, filename: 'nested/' + 'x'.repeat(420) + index + '.ts',
  })))
  await assert.rejects(runGate(f.options), /Cross-batch input limit/)
  assert.deepEqual(f.calls, [])
  assert.deepEqual(f.states, ['pending', 'error'])
})

test('excessive findings block instead of being cut down for synthesis', async () => {
  const f = fixture(changes(33))
  const review = f.options.review
  f.options.review = async (provider, request) => {
    const result = await review(provider, request)
    if (provider === 'claude' && request.first === 1) {
      return editClaude(result, {
        findings: Array.from({ length: 1800 }, (_, line) => ({ ...issue, severity: 'P2', line: line + 1 })),
      })
    }
    return result
  }
  await assert.rejects(runGate(f.options), /Cross-batch input limit/)
  assert.deepEqual(f.states, ['pending', 'error'])
  assert.equal(f.calls.length, 4)
})

test('missing final coverage is an error even after all patches were reviewed', async () => {
  const f = fixture(changes(35))
  const review = f.options.review
  f.options.review = async (name, request) => {
    const result = await review(name, request)
    return name === 'claude' && request.phase === 'cross-batch'
      ? editClaude(result, { reviewedFiles: [1] }) : result
  }
  await assert.rejects(runGate(f.options), /unavailable/)
  assert.deepEqual(f.states, ['pending', 'error'])
  assert.equal(f.calls.length, 6)
})

test('a static SVG is explicitly classified for source review only', async () => {
  const f = fixture([{ filename: 'public/logo.svg', before: null, after: '<svg><path d="M1 1"/></svg>\n' }])
  assert.equal(await runGate(f.options), 'success')
  assert.equal(f.requests[0].payload.files[0].kind, 'svg')
  assert.equal(f.requests[0].payload.files[0].content, f.files[0].patch)
})

test('CI outage after PR identification invalidates an old success without reviewing', async () => {
  const f = fixture()
  seedStatus(f, 39, 'success')
  delete f.data['/actions/runs/13']
  await assert.rejects(runGate(f.options))
  assert.equal(f.data[statusPath][0].state, 'pending')
  assert.deepEqual(f.calls, [])
})

test('a re-run during a batch prevents the next model pair from starting', async () => {
  const f = fixture(changes(33))
  const review = f.options.review
  f.options.review = async (name, input) => {
    const response = await review(name, input)
    if (name === 'claude') f.run.run_attempt++
    return response
  }
  await assert.rejects(runGate(f.options), /Superseded/)
  assert.deepEqual(f.states, ['pending'])
  assert.equal(f.calls.length, 2)
})

test('the actual application check chain and release draft stay separate from review', async () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const gate = read('.github/workflows/main-gate.yml')
  const draft = read('.github/drafts/peak-release.yml.example')
  const f = fixture()
  f.data['/contents/package.json?ref=' + merge] = fileResponse(read('package.json'))
  assert.equal(await runGate(f.options), 'success')
  assert.match(workflow, /^name: Verify Peak$/m)
  assert.match(workflow, /name: verify \(\$\{\{ matrix\.node \}\}\)/)
  assert.match(workflow, /node: \[24, 26\]/)
  assert.ok(workflow.includes('  push:\n    branches: [dev, main]'))
  assert.match(workflow, /ready_for_review/)
  assert.ok(workflow.includes('  workflow_dispatch:'))
  for (const command of ['npm ci --no-audit --no-fund', 'npm run check', 'node --test tests/integration/release.test.mjs']) {
    assert.ok(workflow.includes('- name: Run ' + command + '\n        run: ' + command + '\n'))
  }
  assert.doesNotMatch(workflow, /secrets\.|: write|continue-on-error/)
  assert.match(gate, /workflow_run\.event == 'pull_request'/)
  assert.match(gate, /github\.ref_protected/)
  assert.doesNotMatch(gate, /PEAK_LEDGER|PEAK_VERCEL|PEAK_RELEASE_|release-job/)
  assert.match(draft, /workflow_run\.event == 'push'/)
  assert.match(draft, /environment: peak-release\n/)
  assert.doesNotMatch(draft, /PEAK_APP_PRIVATE_KEY|CODEX_API_KEY|ANTHROPIC_API_KEY|main-gate/)
  const reviewed = fixture([{ filename: '.github/drafts/peak-release.yml.example', before: null, after: draft }])
  assert.equal(await runGate(reviewed.options), 'success')
})

test('the release digest covers the verification workflow, review controller and its tests', () => {
  const tree = ['.github/workflows/verify.yml', 'package.json', 'vercel.json', 'vite.config.ts', 'release.config.json']
    .map(path => ({ path, mode: '100644', type: 'blob', sha: head }))
  const original = getGateDigest(tree)
  for (const path of ['.github/workflows/main-gate.yml', 'scripts/pr-gate/gate.mjs', 'tests/pr-gate.test.mjs']) {
    assert.notEqual(getGateDigest([...tree, { ...tree[0], path }]), original)
  }
  assert.notEqual(getGateDigest([{ ...tree[0], sha: other }, ...tree.slice(1)]), original)
  assert.equal(getGateDigest([...tree, { ...tree[0], path: '.github/drafts/peak-release.yml.example' }]), original)
})

test('current public template is fully normalized, including inactive release placeholders', async () => {
  const after = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
  const f = fixture([{ ...template, after }])
  assert.equal(await runGate(f.options), 'success')
  for (const { payload, request } of f.requests) {
    const content = payload.files[0].content.after
    assert.equal(content.length, after.split('\n').length - 1)
    assert.ok(content.includes('commented-release-disabled'))
    assert.ok(content.includes('commented-reader-placeholder'))
    assert.ok(content.includes('commented-writer-placeholder'))
    assert.ok(content.includes('commented-provider-placeholder'))
    assert.doesNotMatch(request.data, /# |PEAK_|VERCEL_|https:|VITE_TON_NETWORK=/)
  }
})

for (const [name, line] of [
  ['active private setting', 'PEAK_TEAM_ID='],
  ['enabled release comment', '# PEAK_RELEASE_ENABLED=true'],
  ['populated read placeholder', '# PEAK_LEDGER_READ_' + 'TOKEN=unapproved'],
  ['populated write placeholder', '# PEAK_LEDGER_' + 'TOKEN=unapproved'],
  ['populated provider placeholder', '# PEAK_VERCEL_' + 'TOKEN=unapproved'],
  ['public copy of release key', 'VITE_PEAK_RELEASE_SCOPE='],
  ['duplicate placeholder', '# PEAK_RELEASE_SCOPE=\n# PEAK_RELEASE_SCOPE='],
  ['comment suffix', '# PEAK_RELEASE_BASELINE= '],
  ['unapproved public host', 'VITE_APP_URL=https://other.example.com'],
]) {
  test('template rejects ' + name + ' without forwarding anything', async () => {
    const f = fixture([{ ...template, after: line + '\n' }])
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.states, ['pending', 'error'])
  })
}

test('a completed green cannot be renewed on the same merge SHA, even after a pending event', async () => {
  const f = fixture()
  await runGate(f.options)
  seedStatus(f, 103, 'pending')
  await assert.rejects(runGate(f.options), /fresh revision/)
  assert.deepEqual(f.states, ['pending', 'success', 'pending', 'error'])
  assert.deepEqual(f.calls, ['codex', 'claude'])
})

test('a differently cased newer marker invalidates a pending publisher', async () => {
  const f = fixture()
  const review = f.options.review
  f.options.review = (name, request) => {
    if (name === 'claude') {
      f.data[statusPath].unshift({ id: 405, context: statusContext.toLowerCase(), state: 'failure' })
    }
    return review(name, request)
  }
  await assert.rejects(runGate(f.options), /replaced/)
  assert.deepEqual(f.states, ['pending'])
})

for (const scenario of ['earlier success', 'overlap', 'missing page']) {
  test('fail closed on paginated same-SHA history: ' + scenario, async () => {
    const f = fixture()
    for (let i = 0; i < 99; i++) {
      f.data[statusPath].push({ id: 300 + i, state: 'success', context: 'unrelated' })
    }
    if (scenario !== 'missing page') {
      f.data[statusPath + '&page=2'] = scenario === 'overlap' ? [f.data[statusPath][0]]
        : [{ id: 202, state: 'success', context: statusContext.toUpperCase() }]
    }
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.states, ['pending', 'error'])
  })
}

test('a previously superseded green first visible after POST triggers revocation', async () => {
  const f = fixture()
  const publish = f.options.publish
  f.options.publish = async (sha, state) => {
    if (state === 'success') seedStatus(f, 100, 'success')
    return publish(sha, state)
  }
  await assert.rejects(runGate(f.options), /fresh revision/)
  assert.deepEqual(f.states, ['pending', 'success', 'error'])
})

test('a duplicated CI job ID or contradictory duplicate step is not evidence', async () => {
  for (const change of [
    f => { f.jobs[1].id = f.jobs[0].id },
    f => f.jobs[0].steps.push({ ...f.jobs[0].steps[1], conclusion: 'failure' }),
    f => { delete f.jobs[1].id },
  ]) {
    const f = fixture()
    change(f)
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.states, ['pending', 'error'])
  }
})

test('CI job replacement while reviewing the same attempt invalidates both results', async () => {
  const f = fixture()
  const review = f.options.review
  f.options.review = (name, request) => {
    if (name === 'claude') f.jobs[0].id++
    return review(name, request)
  }
  await assert.rejects(runGate(f.options))
  assert.deepEqual(f.states, ['pending', 'error'])
})

test('a policy or CI identity change changes each reviewer request', async () => {
  const f = fixture()
  await runGate(f.options)
  for (const change of [g => { g.options.getPolicyId = () => digest('different') }, g => { g.jobs[0].id++ }]) {
    const g = fixture()
    change(g)
    await runGate(g.options)
    for (let i = 0; i < 2; i++) assert.notEqual(f.requests[i].request.id, g.requests[i].request.id)
  }
})

test('unavailable second target blocks before either service receives its batch', async () => {
  const f = fixture()
  f.options.getPolicyId = () => reviewPolicyId({})
  await assert.rejects(runGate(f.options))
  assert.deepEqual(f.states, ['pending', 'error'])
  assert.deepEqual(f.calls, [])
})

test('review policy checks target identities, excludes credential values and refuses implicit models', () => {
  // Non-credential sentinels. Nothing is loaded from the environment or sent to a provider.
  const config = {
    PEAK_CODEX_MODEL: 'gpt-sample', PEAK_CLAUDE_MODEL: 'claude-sample',
    PEAK_CODEX_IMAGE: 'offline.invalid/codex@sha256:' + 'a'.repeat(64),
    PEAK_CLAUDE_IMAGE: 'offline.invalid/claude@sha256:' + 'b'.repeat(64),
    CODEX_API_KEY: 'a', ANTHROPIC_API_KEY: 'b',
  }
  config.PEAK_REVIEW_TARGETS_SHA256 = targetDigest(config)
  const approved = change => {
    const updated = { ...config, ...change }
    return { ...updated, PEAK_REVIEW_TARGETS_SHA256: targetDigest(updated) }
  }
  const id = reviewPolicyId(config)
  assert.equal(id, reviewPolicyId({ ...config, CODEX_API_KEY: 'c' }))
  assert.notEqual(id, reviewPolicyId(approved({ PEAK_CODEX_MODEL: 'gpt-other' })))
  assert.notEqual(id, reviewPolicyId(approved({ PEAK_CLAUDE_IMAGE: 'offline.invalid/other@sha256:' + 'd'.repeat(64) })))
  for (const change of [{ PEAK_CLAUDE_MODEL: 'claude-latest' }, { PEAK_CODEX_MODEL: '' },
    { PEAK_CLAUDE_MODEL: 'gpt-sample' }, { CODEX_API_KEY: 'b' }, { ANTHROPIC_API_KEY: '' },
    { PEAK_CODEX_IMAGE: 'offline.invalid/untagged' }]) {
    assert.throws(() => reviewPolicyId(approved(change)))
  }
})

test('final reviewers cannot see the other provider’s receipts', async () => {
  const f = fixture(changes(33))
  const review = f.options.review
  f.options.review = async (name, request) => {
    const result = await review(name, request)
    return name === 'claude' && request.first === 1 && request.phase === 'patches'
      ? editClaude(result, { findings: [{ ...issue, severity: 'P2' }] }) : result
  }
  await runGate(f.options)
  for (const { provider, payload } of f.requests.slice(-2)) {
    assert.equal(payload.phase, 'cross-batch')
    assert.equal(payload.receipts[0].report.findings.length, provider === 'claude' ? 1 : 0)
    const other = f.requests.filter(r => r.provider !== provider)
    for (const receipt of other) assert.ok(!JSON.stringify(payload).includes(receipt.request.id))
  }
})

for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped', 'neutral']) {
  test('late early event invalidates the current failed attempt: ' + conclusion, async () => {
    const f = fixture()
    seedStatus(f, 37, 'success')
    Object.assign(f.options.run, { status: 'in_progress', conclusion: null })
    f.run.conclusion = conclusion
    assert.equal(await runGate(f.options), 'pending')
    assert.deepEqual(f.states, ['pending'])
    assert.deepEqual(f.calls, [])
    assert.equal(f.data[statusPath][0].state, 'pending')
  })
}

test('a late invalidation cannot replace a newer attempt or a completed successful attempt', async () => {
  for (const newer of [false, true]) {
    const f = fixture()
    seedStatus(f, 37, 'success')
    Object.assign(f.options.run, { status: 'queued', conclusion: null })
    if (newer) Object.assign(f.run, { run_attempt: 3, conclusion: 'failure' })
    await assert.rejects(runGate(f.options), /Superseded/)
    assert.deepEqual(f.states, [])
    assert.deepEqual(f.calls, [])
  }
})

test('a foreign same-name marker cannot substitute for compensation by our App', async () => {
  for (const state of ['failure', 'pending']) {
    const f = fixture()
    const publish = f.options.publish
    f.options.publish = async (sha, decision) => {
      const id = await publish(sha, decision)
      if (decision === 'success') f.data[statusPath].unshift({
        id: 410, context: statusContext.toLowerCase(), state, creator: { id: 18, type: 'Bot' },
      })
      return id
    }
    await assert.rejects(runGate(f.options), /replaced/)
    assert.deepEqual(f.states, ['pending', 'success', 'error'])
    assert.equal(f.data[statusPath][0].creator.id, 7)
  }
})

test('unidentified status writer and mismatching job SHA cannot supply evidence', async () => {
  for (const corrupt of [
    f => { delete f.jobs[0].head_sha },
    f => { f.jobs[1].head_sha = other },
    f => {
      const publish = f.options.publish
      f.options.publish = async (sha, state) => {
        const id = await publish(sha, state)
        delete f.data[statusPath][0].creator
        return id
      }
    },
  ]) {
    const f = fixture()
    corrupt(f)
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.calls, [])
    assert.ok(!f.states.includes('success'))
  }
})

for (const count of [998, 999, 1000]) {
  test('history preflight includes room for publication, pending plus prior rows = ' + count, async () => {
    const f = fixture()
    const get = f.options.get
    const old = Array.from({ length: count - 1 }, (_, i) =>
      ({ id: 200 + i, state: 'failure', context: 'unrelated' }))
    f.options.get = path => {
      if (!path.startsWith(statusPath)) return get(path)
      const offset = (Number(path.split('&page=')[1] ?? 1) - 1) * 100
      return [...get(statusPath), ...old].slice(offset, offset + 100)
    }
    if (count === 998) {
      assert.equal(await runGate(f.options), 'success')
    } else {
      await assert.rejects(runGate(f.options))
      assert.deepEqual(f.states, ['pending', 'error'])
      assert.deepEqual(f.calls, [])
    }
  })
}

test('pagination evidence forbids a short page with rel=next or an unaccounted file page', async () => {
  const link = '<https://example.invalid/page>; rel="next"'
  assert.throws(() => verifyPage(statusPath, [{}], link))
  assert.throws(() => verifyPage(historyPath, { workflow_runs: [] }, link))
  const f = fixture(changes(100))
  const get = f.options.get
  f.options.get = path => {
    const response = get(path)
    if (path === pagePath(1)) verifyPage(path, response, link)
    return response
  }
  await assert.rejects(runGate(f.options))
  assert.deepEqual(f.calls, [])
})

function offlineConfig() {
  const env = {
    PEAK_CODEX_MODEL: 'gpt-sample', PEAK_CLAUDE_MODEL: 'claude-sample',
    PEAK_CODEX_IMAGE: 'offline.invalid/codex@sha256:' + 'a'.repeat(64),
    PEAK_CLAUDE_IMAGE: 'offline.invalid/claude@sha256:' + 'b'.repeat(64),
    CODEX_API_KEY: 'a', ANTHROPIC_API_KEY: 'b',
  }
  return { ...env, PEAK_REVIEW_TARGETS_SHA256: targetDigest(env) }
}

test('invalid credentials or image configuration stop before any probe or review', async () => {
  const initial = offlineConfig()
  for (const change of [
    { ANTHROPIC_API_KEY: 'a ' }, { CODEX_API_KEY: ' b' }, { CODEX_API_KEY: '\na' },
    { CODEX_API_KEY: 'x\u0000y' }, { ANTHROPIC_API_KEY: 'a\u200b' }, { ANTHROPIC_API_KEY: 'a' },
    { PEAK_CODEX_IMAGE: initial.PEAK_CLAUDE_IMAGE, PEAK_CLAUDE_IMAGE: initial.PEAK_CODEX_IMAGE },
    { PEAK_CLAUDE_IMAGE: 'offline.invalid/other@sha256:' + 'a'.repeat(64) },
    { PEAK_CLAUDE_IMAGE: 'offline.invalid//claude@sha256:' + 'b'.repeat(64) },
    { PEAK_REVIEW_TARGETS_SHA256: undefined },
  ]) {
    const f = fixture()
    const config = { ...initial, ...change }
    if (change.PEAK_CLAUDE_IMAGE && !change.PEAK_CODEX_IMAGE) {
      config.PEAK_REVIEW_TARGETS_SHA256 = targetDigest(config)
    }
    let probes = 0
    f.options.getPolicyId = () => preflightReviewers(config, () => { probes++ })
    await assert.rejects(runGate(f.options))
    assert.equal(probes, 0)
    assert.deepEqual(f.calls, [])
  }
})

test('the second image must start without any provider data before either review', async () => {
  const f = fixture()
  const probes = []
  f.options.getPolicyId = () => preflightReviewers(offlineConfig(), (program, args, options) => {
    probes.push({ program, args, options })
    if (args.includes('claude')) throw new Error('offline CLI probe failed')
    return { stdout: 'synthetic version' }
  })
  await assert.rejects(runGate(f.options))
  assert.equal(probes.length, 4)
  for (const { program, args, options } of probes) {
    assert.equal(program, 'docker')
    assert.deepEqual(Object.keys(options.env), ['PATH'])
    assert.doesNotMatch(args.join(' '), /API_KEY|--mount|example-0.ts/)
    if (args[0] === 'run') {
      assert.ok(args.includes('--network=none') && args.includes('--pull=never') && args.includes('--version'))
    }
  }
  assert.deepEqual(f.calls, [])
})

test('raw duplicate and escaped keys are rejected before they can hide a rejection', () => {
  const { reports, input } = fixture()
  const claude = output('claude', reports.claude)
  const codex = output('codex', reports.codex)
  const lines = codex.stdout.split('\n')
  for (const stdout of [
    claude.stdout.replace('"is_error":false', '"is_error":true,"is_error":false'),
    claude.stdout.replace('"verdict":', '"verdict":"BLOCK","ver\\u0064ict":'),
    claude.stdout.replace('"findings":', '"findings":[{"severity":"P1"}],"findings":'),
  ]) {
    assert.throws(() => assess('claude', { ...claude, stdout }, input), /Duplicate/)
  }
  const message = JSON.parse(lines[2])
  message.item.text = message.item.text.replace('"verdict":', '"verdict":"BLOCK","verdict":')
  for (const stdout of [
    codex.stdout.replace('"type":"turn.completed"', '"type":"turn.failed","type":"turn.completed"'),
    [lines[0], lines[1], JSON.stringify(message), lines[3]].join('\n'),
  ]) {
    assert.throws(() => assess('codex', { ...codex, stdout }, input), /Duplicate/)
  }
})

const protectedKeys = ['VERCEL', 'LEDGER', 'LEDGER_READ'].map(name => 'PEAK_' + name + '_TOKEN')
for (const key of protectedKeys) {
  test('no patch sent for release credential assignments anywhere in ' + key + ' changes', async () => {
    const assignment = key + '=offline-sentinel\n'
    for (const change of [
      { after: assignment },
      { before: assignment },
      { after: '{"' + key + '":\n"offline-sentinel"}\n', filename: 'settings.json' },
      { before: assignment + 'old\n', after: assignment + 'new\n',
        patch: '@@ -1,2 +1,2 @@\n ' + assignment + '-old\n+new' },
    ]) {
      const f = fixture([...changes(100), { filename: 'guide.md', ...change }])
      if (change.patch) {
        f.files.at(-1).additions = f.files.at(-1).deletions = 1
        f.pr.additions--
        f.pr.deletions--
      }
      await assert.rejects(runGate(f.options), /Sensitive release assignment/)
      assert.deepEqual(f.calls, [])
      assert.deepEqual(f.states, ['pending', 'error'])
      assert.doesNotMatch(f.logs.join(' '), /offline-sentinel/)
    }
  })
}

test('a stale earlier failure cannot prove that the latest success was revoked', async () => {
  const f = fixture()
  seedStatus(f, 39, 'failure')
  const get = f.options.get
  const publish = f.options.publish
  f.options.publish = async (sha, state) => {
    const id = await publish(sha, state)
    if (state === 'success') f.run.run_attempt++
    return id
  }
  f.options.get = path => {
    const records = get(path)
    return path === statusPath && records[0]?.state === 'success' ? records.slice(-1) : records
  }
  await assert.rejects(runGate(f.options))
  assert.deepEqual(f.states, ['pending', 'success', 'error'])
})

test('an advertised continuation that returns no statuses is incomplete', async () => {
  for (const next of [false, true]) {
    const f = fixture()
    const get = f.options.get
    f.options.get = path => {
      if (!path.startsWith(statusPath)) return get(path)
      const rows = [...get(statusPath), ...Array.from({ length: 99 }, (_, i) =>
        ({ id: 120 + i, state: 'success', context: 'not the gate' }))]
      if (path.endsWith('&page=2')) return rows.slice(100)
      const page = rows.slice(0, 100)
      if (next) verifyPage(path, page, '<https://example.invalid/next>; rel="next"')
      return page
    }
    if (next) {
      await assert.rejects(runGate(f.options))
      assert.deepEqual(f.calls, [])
      assert.deepEqual(f.states, ['pending', 'error'])
    } else {
      assert.equal(await runGate(f.options), 'success')
    }
  }
})

test('one unavailable API cannot discard newer evidence from the other', async () => {
  for (const missing of [historyPath, '/actions/runs/13']) {
    const f = fixture()
    seedStatus(f, 39, 'success')
    f.run.run_attempt++
    delete f.data[missing]
    await assert.rejects(runGate(f.options), /Superseded/)
    assert.deepEqual(f.states, [])
    assert.deepEqual(f.calls, [])
  }
})

for (const key of protectedKeys) {
  test('bracket assignments, paths and patch section labels cannot carry ' + key, async () => {
    const value = key + '=offline-sentinel'
    for (const change of [
      { after: "process.env['" + key + "'] = 'offline-sentinel'\n" },
      { before: 'process.env["' + key + '"]\n  ||= "offline-sentinel"\n' },
      { after: 'process.env.' + key + ' /* CI */ = "offline-sentinel"\n' },
      { before: 'process.env.' + key + '// CI\n = "offline-sentinel"\n' },
      { after: 'Reference to ' + key + '\n' },
      { filename: 'folder/' + value + '.md' },
      { patch: '@@ -1 +1 @@ ' + value + '\n-old\n+new' },
    ]) {
      const f = fixture([...changes(100), { filename: 'settings.ts', ...change }])
      await assert.rejects(runGate(f.options))
      assert.deepEqual(f.calls, [])
      assert.deepEqual(f.states, ['pending', 'error'])
      assert.doesNotMatch(f.logs.join(' '), /offline-sentinel/)
    }
  })
}

test('the reviewed scanner and its tests do not block unrelated changes to themselves', async () => {
  for (const filename of ['scripts/pr-gate/manifest.mjs', 'tests/pr-gate.test.mjs']) {
    const text = readFileSync(new URL('../' + filename, import.meta.url), 'utf8')
    const f = fixture([{ filename, before: 'old\n' + text, after: 'new\n' + text, patch: '@@ -1 +1 @@\n-old\n+new' }])
    f.files[0].additions = f.files[0].deletions = 1
    f.pr.additions = f.pr.deletions = 1
    assert.equal(await runGate(f.options), 'success')
  }
})

test('a late early event cannot revoke confirmed success when only matching history is available', async () => {
  const f = fixture()
  seedStatus(f, 39, 'success')
  Object.assign(f.options.run, { status: 'queued', conclusion: null })
  delete f.data['/actions/runs/13']
  await assert.rejects(runGate(f.options), /Superseded/)
  assert.deepEqual(f.states, [])
  assert.deepEqual(f.calls, [])
})
