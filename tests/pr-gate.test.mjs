import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { chunk, dib, ico, pattern, png } from './visual-fixtures.mjs'
import { decodeRaster, inspectVisualChanges } from '../scripts/pr-gate/visual.mjs'
import { getGateDigest } from '../scripts/git-ledger.mjs'
import { runGate, statusContext } from '../scripts/pr-gate/gate.mjs'
import { digest, makeManifest } from '../scripts/pr-gate/manifest.mjs'
import { forProvider, makeBatches } from '../scripts/pr-gate/batches.mjs'
import { runWorkflowGate, verifyPage } from '../scripts/pr-gate/main.mjs'
import { prepareReview, readRequest } from '../scripts/pr-gate/claude-action.mjs'
import { checkReceipts, findRun } from '../scripts/pr-gate/receipts.mjs'
import { assess, assessReport, cliEvidence, preflightReviewers, reviewPolicyId, runReviewer, targetDigest } from '../scripts/pr-gate/review.mjs'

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
    // GitHub's API returns the run-name as the name, as seen on the real runs of PR #2.
    name: 'peak-pr-7-' + merge, path: '.github/workflows/verify.yml', display_title: 'peak-pr-7-' + merge,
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
    if (Buffer.isBuffer(before) || Buffer.isBuffer(after)) {
      return {
        filename, previous_filename: previous, sha: right ?? left, additions: 0, deletions: 0,
        status: previous ? 'renamed' : !left ? 'added' : !right ? 'removed' : 'modified',
        ...(patch === undefined ? {} : { patch }),
      }
    }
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
    simulation: true,
  }
  return { options, run, data, jobs, pr, files, reports, states, calls, logs, input, requests }
}

test('only both explicit passes with exact CI evidence authorize the current test merge', async () => {
  const f = fixture()
  f.reports.claude.findings.push({ ...issue, severity: 'P2' })
  assert.equal(await runGate(f.options), 'success')
  assert.deepEqual(f.states, ['pending', 'success'])
  assert.deepEqual(f.calls, ['codex', 'claude'])
  // An advisory finding stays out of the log.
  assert.deepEqual(f.logs.slice(1), ['codex PASS, claude PASS. Source: synthetic. Not an approval.'])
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
    {
      filename: 'two.ts', before: 'a\nb\nc\nd\ne\n', after: 'x\nb\nc\nd\ny\n',
      patch: '@@ -1 +1 @@\n-a\n+x\n@@ -5 +5 @@\n-e\n+y'
    },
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
  const f = fixture([{
    filename: '.env.example',
    before: 'VITE_APP_URL=\n',
    after: '# VITE_TON_NETWORK\nVITE_APP_URL=https://peak.example.com\nVITE_TON_NETWORK=testnet\n'
  }])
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

test('the actual application check chain and release workflow stay separate from review', async () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const gate = read('.github/workflows/main-gate.yml')
  const release = read('.github/workflows/peak-release.yml')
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
  assert.match(release, /workflow_run\.event == 'push'/)
  assert.match(release, /environment: peak-release\n/)
  // Skipped before it reaches the environment until the release is enabled.
  assert.ok(release.includes("    if: >-\n      vars.PEAK_RELEASE_ENABLED == 'true' &&\n"))
  assert.doesNotMatch(release, /PEAK_APP_PRIVATE_KEY|CODEX_API_KEY|ANTHROPIC_API_KEY|main-gate/)
  const reviewed = fixture([{ filename: '.github/drafts/peak-release.yml.example', before: null, after: release }])
  assert.equal(await runGate(reviewed.options), 'success')
  // At its final path the gate blocks it, so it must land before the gate becomes required.
  const installed = fixture([{ filename: '.github/workflows/peak-release.yml', before: null, after: release }])
  await assert.rejects(runGate(installed.options), /Sensitive release assignment/)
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
  ['populated member setting', 'VITE_PEAK_ENV=test'],
  ['duplicate member setting', 'VITE_API_ORIGIN=\nVITE_API_ORIGIN='],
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
    return { stdout: args[0] === 'ps' ? '' : 'synthetic version' }
  })
  await assert.rejects(runGate(f.options))
  // One look proves the finished probe gone. The failed one needs two.
  assert.deepEqual(probes.map(({ args }) => args[0]), ['pull', 'run', 'rm', 'ps', 'pull', 'run', 'rm', 'ps', 'rm', 'ps'])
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

for (const [name, change, isAccepted] of [
  ['both probes finish', {}, true],
  ['a finished probe is still listed at first', { slow: true }, true],
  ['a probe hits its time limit', { run: Object.assign(new Error('offline'), { killed: true }) }, false],
  ['a probe cannot be removed', { stuck: true }, false],
  ['the removal hangs', { rm: Object.assign(new Error('offline'), { killed: true }) }, false],
  ['the check for leftovers fails', { ps: new Error('offline') }, false],
]) {
  test('version probe containers: ' + name, async () => {
    const f = fixture()
    const running = new Set(['peak-probe-of-someone-else'])
    const names = new Set()
    f.options.getPolicyId = () => preflightReviewers(offlineConfig(), async (program, args) => {
      const container = args.find(arg => arg.startsWith('--name='))?.slice(7)
      if (container) {
        assert.match(container, /^peak-probe-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
        assert.equal(names.has(container), false)
        names.add(container)
        running.add(container)
      }
      if (change[args[0]]) throw change[args[0]]
      if (args[0] === 'rm' && !change.stuck && !change.slow) running.delete(args.at(-1))
      const listed = [...running].filter(item => args.at(-1) === 'name=' + item)
      // Docker can still list a container for a moment after its own --rm.
      if (args[0] === 'ps' && change.slow) running.delete(listed[0])
      return { stdout: args[0] === 'ps' ? listed.join('\n') : 'synthetic version' }
    })
    if (isAccepted) {
      assert.equal(await runGate(f.options), 'success')
      assert.equal(names.size, 2)
    } else {
      await assert.rejects(runGate(f.options), /Missing or invalid gate evidence/)
      assert.deepEqual(f.calls, [])
      assert.deepEqual(f.states, ['pending', 'error'])
    }
    if (!change.stuck && !change.rm) assert.deepEqual([...running], ['peak-probe-of-someone-else'])
    assert.ok(running.has('peak-probe-of-someone-else'))
  })
}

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
      {
        before: assignment + 'old\n', after: assignment + 'new\n',
        patch: '@@ -1,2 +1,2 @@\n ' + assignment + '-old\n+new'
      },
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

test('project docs never name a protected release token, which would block every later edit', () => {
  for (const file of ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'DESIGN.md', 'CHANGELOG.md', 'CLAUDE.md']) {
    assert.doesNotMatch(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), /PEAK_(?:LEDGER(?:_READ)?|VERCEL)_TOKEN/i, file)
  }
})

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

// The data store and the delivered event are separate. Advance CI without
// invoking the downstream workflow, even for the first pending write.
function retryWithoutDelivery(f) {
  const previous = structuredClone(f.run)
  Object.assign(f.run, { run_attempt: previous.run_attempt + 1, status: 'in_progress', conclusion: null })
  const early = structuredClone(f.run)
  function finish() {
    const jobs = f.jobs.map(job => ({ ...job, id: job.id + 100, run_attempt: f.run.run_attempt }))
    f.data['/actions/runs/' + f.run.id + '/attempts/' + f.run.run_attempt + '/jobs'] = { total_count: 2, jobs }
    Object.assign(f.run, { status: 'completed', conclusion: 'success' })
    return jobs
  }
  return { previous, early, finish }
}

test('counterexample: the negative-only workflow inherits an old green until it can invalidate', async () => {
  const f = fixture()
  // Use the V2 verifier and synthetic publisher to create a real fixture
  // approval. Only the negative-only workflow handles subsequent deliveries.
  assert.equal(await runGate(f.options), 'success')
  const prior = structuredClone(f.data[statusPath][0])
  const { previous, early, finish } = retryWithoutDelivery(f)
  assert.equal(f.run.status, 'in_progress')
  assert.equal(f.run.run_attempt, 3)
  assert.deepEqual(f.data[statusPath][0], prior)
  const jobs = finish()
  assert.deepEqual(jobs.map(job => [job.name, job.run_attempt, job.conclusion]),
    [['verify (24)', 3, 'success'], ['verify (26)', 3, 'success']])
  // Even a rule requiring two *current* Node passes plus the pinned App
  // context would see all three here. This is a projection, not a GitHub API.
  assert.equal(prior.context, statusContext)
  assert.equal(prior.state, 'success')
  assert.deepEqual(prior.creator, { type: 'Bot', id: 7 })
  assert.deepEqual(f.requests.map(r => r.payload.version.attempt), [2, 2])
  assert.deepEqual(f.states, ['pending', 'success'])
  assert.deepEqual(f.data[statusPath][0], prior)
  for (const run of [previous, early]) {
    await assert.rejects(runWorkflowGate({ ...f.options, run }), /Superseded/)
    assert.deepEqual(f.data[statusPath][0], prior)
  }
  // The completed delivery can retire this success, but only afterwards.
  await assert.rejects(runWorkflowGate({ ...f.options, run: structuredClone(f.run) }), /fresh revision/)
  assert.deepEqual(f.states, ['pending', 'success', 'pending', 'error'])
  assert.deepEqual(f.calls, ['codex', 'claude'])
})

test('counterexample: receiving a retry cannot revoke a prior success if the first write fails', async () => {
  const f = fixture()
  seedStatus(f, 39, 'success')
  const { early } = retryWithoutDelivery(f)
  const attempted = []
  await assert.rejects(runWorkflowGate({
    ...f.options, run: early,
    publish(sha, state) {
      attempted.push([sha, state])
      throw new Error('offline write failure')
    },
  }), /offline write failure/)
  assert.deepEqual(attempted, [[merge, 'pending']])
  assert.equal(f.data[statusPath][0].state, 'success')
  assert.deepEqual(f.calls, [])
})

test('counterexample: an outstanding V2 success can arrive after the new workflow wrote pending', async () => {
  const f = fixture()
  const publish = f.options.publish
  await assert.rejects(runGate({
    ...f.options,
    async publish(sha, state) {
      if (state === 'success') {
        const { early } = retryWithoutDelivery(f)
        assert.equal(await runWorkflowGate({ ...f.options, run: early }), 'pending')
        assert.deepEqual(f.states, ['pending', 'pending'])
      }
      if (state === 'error') throw new Error('old writer unavailable')
      return publish(sha, state)
    },
  }), /old writer unavailable/)
  assert.deepEqual(f.states, ['pending', 'pending', 'success'])
  assert.equal(f.data[statusPath][0].state, 'success')
  assert.equal(f.run.run_attempt, 3)
})

test('a new same-SHA run remains blocked with completion first and duplicate late deliveries', async () => {
  const f = fixture()
  seedStatus(f, 39, 'success')
  const current = { ...f.run, id: 14, run_number: 9, run_attempt: 1 }
  f.data['/actions/runs/14'] = current
  f.data[historyPath] = { total_count: 2, workflow_runs: [current, f.run] }
  const early = { ...current, status: 'in_progress', conclusion: null }
  assert.equal(f.data[statusPath][0].state, 'success')
  await assert.rejects(runWorkflowGate({ ...f.options, run: current }), /fresh revision/)
  const blocked = structuredClone(f.data[statusPath][0])
  assert.equal(blocked.state, 'error')
  for (const run of [early, f.options.run, early]) {
    await assert.rejects(runWorkflowGate({ ...f.options, run }), /Superseded/)
    assert.deepEqual(f.data[statusPath][0], blocked)
  }
  assert.deepEqual(f.states, ['pending', 'error'])
  assert.deepEqual(f.calls, [])
})

test('the trusted workflow entry point uses the guarded publisher', () => {
  const workflowText = readFileSync(new URL('../.github/workflows/main-gate.yml', import.meta.url), 'utf8')
  const controller = readFileSync(new URL('../scripts/pr-gate/main.mjs', import.meta.url), 'utf8')
  assert.match(workflowText, /^ +run: node scripts\/pr-gate\/main\.mjs$/m)
  const entry = controller.slice(controller.indexOf('async function main(env)'))
  assert.match(entry, /await runWorkflowGate\(\{/)
  assert.doesNotMatch(entry, /\brunGate\(|simulation/)
})

test('the workflow withholds success after valid CI and both reviews, even on a fresh SHA', async () => {
  const f = fixture()
  const completed = structuredClone(f.run)
  for (const status of ['queued', 'in_progress']) {
    Object.assign(f.run, { status, conclusion: null })
    assert.equal(await runWorkflowGate({ ...f.options, run: structuredClone(f.run) }), 'pending')
    assert.deepEqual(f.calls, [])
  }
  Object.assign(f.run, completed)
  await assert.rejects(runWorkflowGate(f.options), /Merge authorization unavailable/)
  assert.deepEqual(f.calls, ['codex', 'claude'])
  assert.deepEqual(f.states, ['pending', 'pending', 'pending', 'error'])
  assert.equal(f.data[statusPath][0].state, 'error')
})

test('even stale CI and history reads cannot make this workflow send a fresh success', async () => {
  const f = fixture()
  seedStatus(f, 39, 'success')
  const { previous } = retryWithoutDelivery(f)
  const get = f.options.get
  f.options.get = path => {
    if (path === '/actions/runs/13') return structuredClone(previous)
    if (path === historyPath) return { total_count: 1, workflow_runs: [structuredClone(previous)] }
    if (path === statusPath) return get(path).filter(status => status.id !== 39)
    return get(path)
  }
  await assert.rejects(runWorkflowGate(f.options), /Merge authorization unavailable/)
  assert.deepEqual(f.calls, ['codex', 'claude'])
  assert.equal(f.run.run_attempt, 3)
  assert.deepEqual(f.states, ['pending', 'error'])
  assert.deepEqual(f.data[statusPath].map(status => status.state), ['error', 'pending', 'success'])
})

test('the workflow keeps early invalidation, failed CI and each independent veto', async () => {
  const early = fixture()
  seedStatus(early, 39, 'success')
  for (const run of [early.run, early.options.run]) Object.assign(run, { status: 'in_progress', conclusion: null })
  assert.equal(await runWorkflowGate(early.options), 'pending')
  assert.deepEqual(early.states, ['pending'])
  assert.deepEqual(early.calls, [])

  const failed = fixture()
  failed.jobs[1].conclusion = 'cancelled'
  await assert.rejects(runWorkflowGate(failed.options))
  assert.deepEqual(failed.states, ['pending', 'error'])
  assert.deepEqual(failed.calls, [])

  for (const provider of ['codex', 'claude']) {
    const f = fixture()
    f.reports[provider].verdict = 'BLOCK'
    await assert.rejects(runWorkflowGate(f.options), /blocked/)
    assert.deepEqual(f.calls, ['codex', 'claude'])
    assert.deepEqual(f.states, ['pending', 'failure'])
  }
})

test('an unavailable blocking write cannot turn a withheld approval into success', async () => {
  const f = fixture()
  const publish = f.options.publish
  const attempted = []
  f.options.publish = async (sha, state) => {
    attempted.push(state)
    if (state === 'error') throw new Error('offline write failure')
    return publish(sha, state)
  }
  await assert.rejects(runWorkflowGate(f.options), /offline write failure/)
  assert.deepEqual(attempted, ['pending', 'error'])
  assert.deepEqual(f.states, ['pending'])
})

const sampleSession = '00000000-0000-4000-8000-000000000001'

const otherContainer = 'peak-review-of-someone-else'

// Replace only the docker executable. The actual adapter starts a local double, so
// this exercises CLI plumbing without a container, network, credential or model.
async function withDockerDouble(change, action, isOnPath = true) {
  const folder = mkdtempSync(join(tmpdir(), 'peak-docker-double-'))
  const path = process.env.PATH
  mkdirSync(join(folder, 'containers'))
  writeFileSync(join(folder, 'containers', otherContainer), '')
  writeFileSync(join(folder, 'docker'), `#!${process.execPath}
const { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const change = ${JSON.stringify(change)}
// The folder stands in for the daemon: a container outlives a killed client until rm or its own end.
const daemon = __dirname + '/containers/'
const [command, ...args] = process.argv.slice(2)
const name = command === 'run' ? args.find(arg => arg.startsWith('--name=')).slice(7) : args.at(-1).replace('name=', '')
appendFileSync(__dirname + '/calls', command + ' ' + (command === 'run' ? name : args.join(' ')) + '\\n')
if (change.stderr) console.error(change.stderr)
if (change[command] === 'hang') return setTimeout(() => {}, 20000)
if (change[command] === 'fail') return process.exitCode = 1
if (command === 'rm') return rmSync(daemon + name, { force: true })
if (command === 'ps') {
  if (change.ps === 'slow') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
  console.log(readdirSync(daemon).filter(item => item.includes(name)).join('\\n'))
  // The create request of a killed client arrives after the first look.
  const late = __dirname + '/late-' + name
  if (change.late && !existsSync(late)) for (const path of [late, daemon + name]) writeFileSync(path, '')
  return
}
if (!change.late) writeFileSync(daemon + name, '')
const provider = process.argv.includes('claude') ? 'claude' : 'codex'
const prompt = readFileSync(0, 'utf8')
const files = JSON.parse(prompt.split('\\n').at(-1)).files
const report = { verdict: 'PASS', complete: true, findings: [], reviewedFiles: files.map(file => file.index),
  reviewId: /Copy this reviewId exactly: (\\w+)/.exec(prompt)[1], ...change[provider + 'Report'] }
const lines = provider === 'claude'
  ? [{ type: 'result', subtype: 'success', is_error: false, structured_output: report,
      session_id: '${sampleSession}', modelUsage: { 'claude-sample': {} }, ...change.claude }]
  : [{ type: 'thread.started', thread_id: '${sampleSession}', ...change.codex }, { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(report) } },
      { type: 'turn.completed' }]
// A null override removes the field.
const answer = lines.map(line => JSON.stringify(line, (key, value) => value === null ? undefined : value)).join('\\n')
process.exitCode = change.code ?? 0
// A slow double ends by itself with a valid PASS, so a missing timeout cannot look like a rejection.
setTimeout(() => {
  console.log((change.before ?? '') + (change.raw ?? answer) + ' '.repeat(change.padding ?? 0))
  if (!change.stuck) rmSync(daemon + name, { force: true })
}, change.delay ?? 0)
`, { mode: 0o755 })
  if (isOnPath) process.env.PATH = folder + delimiter + path
  try {
    return await action(folder)
  } finally {
    if (isOnPath) process.env.PATH = path
    rmSync(folder, { recursive: true })
  }
}

function cliReview(provider, request) {
  const config = offlineConfig()
  return provider === 'codex'
    ? runReviewer(provider, request, config.PEAK_CODEX_IMAGE, config.CODEX_API_KEY, config.PEAK_CODEX_MODEL)
    : runReviewer(provider, request, config.PEAK_CLAUDE_IMAGE, config.ANTHROPIC_API_KEY, config.PEAK_CLAUDE_MODEL)
}

test('synthetic passes never approve outside the explicit simulation', async () => {
  for (const simulation of [undefined, false, 'true', 1]) {
    for (const gate of [runGate, runWorkflowGate]) {
      const f = fixture()
      await assert.rejects(gate({ ...f.options, simulation }), /Synthetic review results cannot approve/)
      assert.deepEqual(f.calls, ['codex', 'claude'])
      assert.deepEqual(f.states, ['pending', 'error'])
    }
  }
})

test('the offline simulation publishes text that is not the formal approval', async () => {
  const f = fixture()
  const { publish } = f.options
  const texts = []
  f.options.publish = (sha, state, text) => { texts.push(text); return publish(sha, state) }
  assert.equal(await runGate(f.options), 'success')
  assert.equal(texts.at(-1), 'Synthetic simulation only. No merge approval.')
  assert.equal(f.logs.at(-1), 'codex PASS, claude PASS. Source: synthetic. Not an approval.')
})

test('two complete CLI passes still block without provider platform receipts, in every mode', async () => {
  await withDockerDouble({}, async () => {
    for (const simulation of [undefined, true]) {
      for (const gate of [runGate, runWorkflowGate]) {
        const f = fixture(changes(33))
        await assert.rejects(gate({ ...f.options, simulation, review: cliReview }), /platform receipts unavailable/)
        assert.deepEqual(f.states, ['pending', 'error'])
        // Two batches and the synthesis all ran. The stop is the receipt, not missing coverage.
        assert.match(f.logs[0], /^Manifest [0-9a-f]{64}, 33 files, 2 batches$/)
        assert.deepEqual(f.logs.slice(1), ['codex PASS, claude PASS. Source: cli. Not an approval.'])
      }
    }
  })
})

test('one CLI result mixed with one synthetic result blocks, even in the simulation', async () => {
  await withDockerDouble({}, async () => {
    for (const real of ['codex', 'claude']) {
      const f = fixture()
      const { review } = f.options
      f.options.review = (provider, request) => (provider === real ? cliReview : review)(provider, request)
      await assert.rejects(runGate(f.options), /Synthetic review results cannot approve/)
      assert.deepEqual(f.states, ['pending', 'error'])
    }
  })
})

for (const [name, change, reason] of [
  ['missing Claude session', { claude: { session_id: null } }, /claude incomplete/],
  ['malformed Codex thread', { codex: { thread_id: 'line\nbreak' } }, /codex incomplete/],
  ['missing Claude model usage', { claude: { modelUsage: null } }, /claude incomplete/],
  ['fallback model', { claude: { modelUsage: { 'claude-other': {} } } }, /claude incomplete/],
  ['an additional model', { claude: { modelUsage: { 'claude-sample': {}, 'claude-other': {} } } }, /claude incomplete/],
  ['a CLI rejection', { codexReport: { verdict: 'BLOCK' } }, /review blocked/],
]) {
  test('CLI evidence fails closed on ' + name, async () => {
    await withDockerDouble(change, async () => {
      const f = fixture()
      await assert.rejects(runGate({ ...f.options, review: cliReview }), reason)
      assert.equal(f.states.includes('success'), false)
    })
  })
}

test('CLI origin cannot be copied, relabelled, edited or moved to another request', async () => {
  await withDockerDouble({}, async () => {
    const data = JSON.stringify({ files: [{ index: 1 }] })
    const request = { id: digest('claude\n' + data), first: 1, count: 1, data }
    const result = await cliReview('claude', request)
    assert.equal(cliEvidence('claude', result, request).session, sampleSession)
    assert.equal(cliEvidence('claude', { ...result }, request), null)
    assert.equal(cliEvidence('claude', { ...result, source: 'cli', official: true }, request), null)
    assert.throws(() => { result.stdout = '' }, TypeError)
    assert.throws(() => cliEvidence('codex', result, request), /mismatch/)
    assert.throws(() => cliEvidence('claude', result, { ...request, id: 'other' }), /mismatch/)
  })
})

// The adapter in its own process, with the double on PATH. Everything it prints or writes is
// compared literally, so input, arguments, credentials, raw output and findings cannot slip through.
const marker = 'offline-marker'
function startAdapter(folder) {
  const config = offlineConfig()
  const manifest = { id: 'e'.repeat(64), version: { merge }, entries: [{ index: 1, kind: 'text', filename: marker + '.ts', patch: '+' + marker }] }
  const channels = ['GITHUB_OUTPUT', 'GITHUB_STEP_SUMMARY', 'GITHUB_ENV', 'GITHUB_STATE'].map(name => [name, join(folder, name)])
  for (const [, path] of channels) writeFileSync(path, '')
  const script = join(folder, 'adapter.mjs')
  writeFileSync(script, `
import { reviewAll } from ${JSON.stringify(new URL('../scripts/pr-gate/batches.mjs', import.meta.url).href)}
import { runReviewer } from ${JSON.stringify(new URL('../scripts/pr-gate/review.mjs', import.meta.url).href)}
const config = ${JSON.stringify(config)}
const review = (provider, input) => provider === 'codex'
  ? runReviewer(provider, input, config.PEAK_CODEX_IMAGE, config.CODEX_API_KEY, config.PEAK_CODEX_MODEL)
  : runReviewer(provider, input, config.PEAK_CLAUDE_IMAGE, config.ANTHROPIC_API_KEY, config.PEAK_CLAUDE_MODEL)
const { state, description } = await reviewAll(${JSON.stringify(manifest)}, review, () => {}, message => console.log(message), true)
console.log(state + ': ' + description)
`)
  const child = spawn(process.execPath, [script], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: folder, ...Object.fromEntries(channels) }
  })
  let text = ''
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => { text += chunk })
  const done = new Promise(resolve => child.once('close', (code, signal) => resolve({
    code, signal, text,
    written: channels.map(([, path]) => readFileSync(path, 'utf8')).join('')
  })))
  return { child, done }
}
const adapterStart = 'Manifest ' + 'e'.repeat(64) + ', 1 files, 1 batches\n'
const passed = 'codex PASS, claude PASS. Source: cli. Not an approval.\nerror: Provider platform receipts unavailable\n'
const invalid = 'codex INVALID, claude INVALID\nerror: codex and claude incomplete or unavailable\n'
const claudeInvalid = 'codex PASS, claude INVALID\nerror: claude incomplete or unavailable\n'

for (const [name, change, expected] of [
  ['a clean pair', {}, passed],
  ['diagnostics on stderr', { stderr: marker }, passed],
  ['advisory findings', { claudeReport: { findings: [{ ...issue, severity: 'P3', line: 4242 }] } }, passed],
  ['a P0 finding', { claudeReport: { findings: [{ ...issue, severity: 'P0', line: 4242 }] } },
    'codex PASS, claude BLOCK\nfailure: At least one review blocked this change\n'],
  ['a blocking verdict from both', { codexReport: { verdict: 'BLOCK' }, claudeReport: { verdict: 'BLOCK' } },
    'codex BLOCK, claude BLOCK\nfailure: At least one review blocked this change\n'],
  ['one blocking and one invalid answer', { codexReport: { verdict: 'BLOCK' }, claudeReport: { complete: false } },
    'codex BLOCK, claude INVALID\nerror: claude incomplete or unavailable\n'],
  ['free text in a finding', { claudeReport: { findings: [{ ...issue, text: marker }] } }, claudeInvalid],
  ['free text as a category', { claudeReport: { findings: [{ ...issue, category: marker }] } }, claudeInvalid],
  ['free text as a line', { claudeReport: { findings: [{ ...issue, line: marker }] } }, claudeInvalid],
  ['an extra answer field', { claudeReport: { note: marker } }, claudeInvalid],
  ['an unknown verdict', { claudeReport: { verdict: '::notice::' + marker } }, claudeInvalid],
  ['free text as a session', { claude: { session_id: marker } }, claudeInvalid],
  ['an unrequested model', { claude: { modelUsage: { [marker]: {} } } }, claudeInvalid],
  ['a failed process with a valid answer', { code: 1 }, invalid],
  ['a workflow command', { raw: '::error::' + marker }, invalid],
  ['a workflow command before the answer', { before: '::add-mask::' + marker + '\n' }, invalid],
  ['no answer', { raw: '' }, invalid],
  ['an oversized answer', { padding: 600000 }, invalid],
]) {
  test('the adapter process reveals only fixed verdicts for ' + name, async () => {
    await withDockerDouble(change, async folder => {
      assert.deepEqual(await startAdapter(folder).done, { code: 0, signal: null, text: adapterStart + expected, written: '' })
    })
  })
}

test('the adapter process stays silent about a CLI that cannot start', async () => {
  await withDockerDouble({}, async folder => {
    rmSync(join(folder, 'docker'))
    assert.deepEqual(await startAdapter(folder).done, { code: 0, signal: null, text: adapterStart + invalid, written: '' })
  })
})

const containers = folder => readdirSync(join(folder, 'containers'))
async function until(check) {
  for (let turn = 0; !check(); turn++) {
    assert.ok(turn < 500, 'The double did not get ready')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

for (const [name, change, expected] of [['success', {}, passed], ['failure', { code: 1 }, invalid],
['a container that outlives its client', { stuck: true }, passed]]) {
  test('only the two containers of this run are removed after ' + name, async () => {
    await withDockerDouble(change, async folder => {
      assert.equal((await startAdapter(folder).done).text, adapterStart + expected)
      assert.deepEqual(containers(folder), [otherContainer])
      const calls = readFileSync(join(folder, 'calls'), 'utf8').trim().split('\n')
      const own = calls.filter(call => call.startsWith('run ')).map(call => call.slice(4))
      assert.equal(new Set(own).size, 2)
      for (const item of own) assert.match(item, /^peak-review-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
      assert.deepEqual(calls.sort(), own.flatMap(item =>
        ['run ' + item, 'rm --force ' + item, 'ps --all --quiet --filter name=' + item]).sort())
    })
  })
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  for (const [name, change] of [['', {}], [' while the container is still being created', { late: true }]]) {
    test(signal + name + ' removes the containers and gives no pass', async () => {
      await withDockerDouble({ ...change, delay: 4000 }, async folder => {
        const { child, done } = startAdapter(folder)
        await until(() => existsSync(join(folder, 'calls')))
        child.kill(signal)
        assert.deepEqual(await done, { code: 0, signal: null, text: adapterStart + invalid, written: '' })
        assert.deepEqual(containers(folder), [otherContainer])
      })
    })
  }
}

test('SIGKILL gives no verdict but leaves the containers to their own time limit', async () => {
  await withDockerDouble({ delay: 4000 }, async folder => {
    const { child, done } = startAdapter(folder)
    await until(() => containers(folder).length === 3)
    child.kill('SIGKILL')
    assert.deepEqual(await done, { code: null, signal: 'SIGKILL', text: adapterStart, written: '' })
    assert.equal(containers(folder).length, 3)
  })
})

// The answers are valid in every case. Only the proof of removal is missing. Each adapter has
// its own process and daemon folder, so the slow cases can wait at the same time.
test('two complete passes become invalid within a bounded time without proof of removal', async () => {
  await Promise.all([
    ['rm fails', { stuck: true, rm: 'fail' }], ['ps fails', { ps: 'fail' }], ['rm hangs', { rm: 'hang' }],
    ['ps hangs', { ps: 'hang' }], ['cancelled during cleanup', { rm: 'hang' }, 'SIGTERM'],
  ].map(([name, change, signal]) => withDockerDouble({ ...change, stderr: marker }, async folder => {
    const start = Date.now()
    const { child, done } = startAdapter(folder)
    if (signal) {
      await until(() => existsSync(join(folder, 'calls')) && readFileSync(join(folder, 'calls'), 'utf8').split('rm ').length === 3)
      child.kill(signal)
    }
    assert.deepEqual(await done, { code: 0, signal: null, text: adapterStart + invalid, written: '' }, name)
    assert.ok(Date.now() - start < 15000, name)
    assert.ok(containers(folder).includes(otherContainer), name)
  }, false)))
})

test('a signal during the cleanup turns a finished answer into an error', async () => {
  await withDockerDouble({ ps: 'slow' }, async folder => {
    const { child, done } = startAdapter(folder)
    await until(() => existsSync(join(folder, 'calls')) && readFileSync(join(folder, 'calls'), 'utf8').split('ps ').length === 3)
    child.kill('SIGTERM')
    assert.equal((await done).text, adapterStart + invalid)
  })
})

for (const [name, change, isRunning] of [['a running container', {}, true], ['a client that has not started', {}, false],
['a container created late', { late: true }, true]]) {
  test('the time limit removes ' + name + ' and cannot pass', async t => {
    await withDockerDouble({ ...change, delay: 4000 }, async folder => {
      const data = JSON.stringify({ files: [{ index: 1 }] })
      const request = { id: digest('claude\n' + data), first: 1, count: 1, data }
      t.mock.timers.enable({ apis: ['setTimeout'] })
      const result = cliReview('claude', request)
      const check = assert.rejects(result, /^Error: Reviewer timed out$/)
      t.mock.timers.tick(8 * 60 * 1000 - 1)
      for (let turn = 0; isRunning && !existsSync(join(folder, 'calls')) && turn < 1e6; turn++) await new Promise(resolve => setImmediate(resolve))
      t.mock.timers.tick(1)
      t.mock.timers.reset()
      await check
      assert.deepEqual(containers(folder), [otherContainer])
      assert.equal(process.listenerCount('SIGINT') + process.listenerCount('SIGTERM'), 0)
    })
  })
}

test('an unfinished review leaves the status pending', async () => {
  const f = fixture()
  const started = new Promise(resolve => { f.options.review = () => { resolve(); return new Promise(() => { }) } })
  runGate(f.options)
  await started
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(f.states, ['pending'])
  assert.equal(f.logs.length, 1)
})

test('the log does not show which batch or pass was blocked', async () => {
  const logs = []
  for (const blocked of [1, 2, 3]) {
    const f = fixture(changes(33))
    const { review } = f.options
    let pass = 0
    f.options.review = async (provider, request) => {
      const result = await review(provider, request)
      return provider === 'claude' && ++pass === blocked ? editClaude(result, { verdict: 'BLOCK' }) : result
    }
    await assert.rejects(runGate(f.options), /At least one review blocked/)
    logs.push(f.logs)
  }
  assert.deepEqual(logs[0].slice(1), ['codex PASS, claude BLOCK'])
  assert.deepEqual(logs[1], logs[0])
  assert.deepEqual(logs[2], logs[0])
})

const newPng = { filename: 'public/a.png', before: null, after: png() }
const oldIco = { filename: 'public/a.ico', before: ico(), after: null }
const visualChanges = [
  newPng, oldIco,
  { filename: 'public/b.png', before: png(), after: png(8, { pixels: pattern(8, 1) }) },
  { filename: 'public/c.ico', previous: 'public/old.ico', before: ico(), after: ico() },
  { filename: 'public/d.ico', previous: 'public/other.ico', before: ico(), after: ico([[16, png(16)]]) },
]
const rejectedImages = [
  ['metadata', 'png', png(8, { extra: [chunk('tEXt', Buffer.from('offline-marker'))] })],
  ['animation', 'png', png(8, { extra: [chunk('acTL', Buffer.alloc(8))] })],
  ['truncated', 'png', png().subarray(0, -1)],
  ['trailing', 'png', Buffer.concat([png(), Buffer.of(1)])],
  ['text masquerading as image', 'png', Buffer.from('offline-marker')],
  ['wrong extension', 'ico', png()],
  ['binary in text', 'ts', png()],
  ['undocumented type', 'unknown', png()],
  ['other raster', 'jpg', png()],
  ['oversized blob', 'png', Buffer.alloc(512001)],
  ['oversized dimensions', 'png', png(513, { rows: Buffer.of(0) })],
  ['bad final frame', 'ico', ico([[32, dib(32)], [16, Buffer.alloc(40)]])],
  ['duplicate size', 'ico', ico([[16, dib(16)], [16, png(16)]])],
  ['unlisted data', 'ico', Buffer.concat([ico(), Buffer.of(0)])],
  ['empty', 'png', Buffer.alloc(0)],
]
for (const [scenario, spec] of [
  ...visualChanges.map((item, index) => ['operation ' + index, item]),
  ...rejectedImages.map(([name, ext, after]) => [name, { ...newPng, filename: 'public/blocked.' + ext, after }]),
]) {
  test('V2 visual barrier before any text batch: ' + scenario, async () => {
    const f = fixture([...changes(33), spec])
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.states, ['pending', 'error'])
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.requests, [])
    assert.doesNotMatch(f.logs.join(' '), /offline-marker|public\/|base64/i)
  })
}

function inspect(f, { pending = 41, jobs = [['verify (24)', 1024], ['verify (26)', 1026]],
  policyId = digest('offline-policy'), workflowDigest = digest(workflow) } = {}) {
  return inspectVisualChanges(f.pr, f.run, pending, f.options.get, { jobs, policyId, workflowDigest })
}

test('the blocked visual inventory binds every old and new side, including unchanged rename frames', async () => {
  const f = fixture([...visualChanges, ...changes(1)])
  const plan = await inspect(f)
  assert.equal(plan.state, 'blocked')
  assert.equal(plan.frameCount, 16)
  assert.notEqual(plan.bindings.codex, plan.bindings.claude)
  assert.deepEqual(plan.inventory.map(item => item.status),
    ['added', 'removed', 'modified', 'renamed', 'renamed', 'modified'])
  for (const [i, spec] of visualChanges.entries()) {
    const item = plan.inventory[i]
    for (const side of ['before', 'after']) {
      const original = spec[side]
      if (!original) {
        assert.equal(item[side], null)
        continue
      }
      const entry = item[side]
      assert.equal(entry.pathSha256, digest(side === 'before' ? spec.previous ?? spec.filename : spec.filename))
      assert.equal(entry.sha256, digest(original))
      assert.equal(entry.length, original.length)
      assert.equal(entry.blob, createHash('sha1').update('blob ' + original.length + '\0').update(original).digest('hex'))
      assert.equal(entry.mode, '100644')
      assert.deepEqual(entry.frames.map(frame => frame.index), entry.frames.map((_, index) => index))
    }
  }
  const frames = plan.inventory[1].before.frames
  assert.deepEqual(frames.map(frame => frame.width), [48, 32, 16])
  for (const frame of frames) {
    assert.equal(frame.rgbaSha256, digest(pattern(frame.width)))
    assert.equal(frame.sourceSha256, digest(dib(frame.width)))
    assert.equal(frame.pngSha256, digest(png(frame.width)))
  }
  assert.doesNotMatch(JSON.stringify(plan), /public\/|src\/|base64|iVBOR|example-0|@@|old\\n/)
  assert.throws(() => makeBatches(plan), /Unsupported/)
  assert.throws(() => makeBatches({ entries: plan.inventory }), /Unsupported/)
  assert.deepEqual(f.calls, [])
})

test('provider bindings change with either side, paths, non-first frames, other files and attempt evidence', async () => {
  const specs = [...visualChanges, ...changes(1)]
  const original = await inspect(fixture(specs))
  const ids = new Set([original.changeId])
  async function different(f, options) {
    const plan = await inspect(f, options)
    assert.equal(plan.state, 'blocked')
    assert.ok(!ids.has(plan.changeId))
    ids.add(plan.changeId)
    for (const provider of ['codex', 'claude']) assert.notEqual(plan.bindings[provider], original.bindings[provider])
    return plan
  }
  const edit = (i, change) => fixture(specs.map((spec, n) => n === i ? { ...spec, ...change } : spec))
  const recompressed = await different(edit(0, { after: png(8, { level: 0 }) }))
  assert.deepEqual(recompressed.inventory[0].after.frames[0].rgbaSha256, original.inventory[0].after.frames[0].rgbaSha256)
  assert.notEqual(recompressed.inventory[0].after.sha256, original.inventory[0].after.sha256)
  await different(edit(0, { filename: 'public/new.png' }))
  await different(edit(3, { previous: 'public/prior.ico' }))
  const changedFrame = ico([[48, dib(48)], [32, dib(32)], [16, dib(16, pattern(16, 17))]])
  await different(edit(1, { before: changedFrame }))
  await different(edit(3, { after: changedFrame }))
  await different(edit(2, { before: png(8, { pixels: pattern(8, 5) }) }))
  await different(edit(5, { after: 'different\n' }))
  await different(fixture([...specs].reverse()))
  const retry = fixture(specs)
  retry.run.run_attempt++
  await different(retry)
  for (const options of [{ pending: 42 }, { jobs: [['verify (24)', 1024], ['verify (26)', 2026]] },
  { policyId: digest('other-policy') }, { workflowDigest: digest('other-workflow') }]) {
    await different(fixture(specs), options)
  }
})

function mutate(bytes, pos, value) {
  const copy = Buffer.from(bytes)
  copy[pos] = value ?? (copy[pos] ^ 1)
  return copy
}

for (const [name, ext, data] of [
  ...rejectedImages,
  ['damaged CRC', 'png', mutate(png(), 29)],
  ['invalid zlib', 'png', png(8, { compressed: Buffer.of(1, 2, 3) })],
  ['extra deflate data', 'png', png(8, { compressed: Buffer.concat([deflateSync(Buffer.alloc(264, 1)), Buffer.of(9)]) })],
  ['inflation beyond declared size', 'png', png(1, { rows: Buffer.alloc(100000) })],
  ['short decoded stream', 'png', png(8, { rows: Buffer.of(0, 1, 2) })],
  ['invalid row filter', 'png', png(1, { rows: Buffer.of(5, 1, 2, 3, 255) })],
  ['hidden RGB', 'png', png(2, { pixels: mutate(pattern(2), 3, 0) })],
  ['all transparent', 'png', png(1, { pixels: Buffer.alloc(4) })],
  ['private unknown chunk', 'png', png(8, { extra: [chunk('aaAa', Buffer.of(1))] })],
  ['ICO overlap', 'ico', mutate(ico(), 34, 54)],
  ['ICO count mismatch', 'ico', mutate(ico(), 4, 4)],
  ['ICO aliased offset', 'ico', mutate(mutate(ico(), 34, 54), 35, 0)],
  ['ICO header cut short', 'ico', ico().subarray(0, 22)],
  ['ICO cursor header', 'ico', mutate(ico(), 2, 2)],
  ['ICO PNG size mismatch', 'ico', ico([[16, png(32)]])],
  ['ICO nested metadata', 'ico', ico([[16, png(16, { extra: [chunk('iTXt')] })]])],
  ['ICO invalid mask', 'ico', mutate(ico(), 15085)],
  ['ICO compressed DIB', 'ico', mutate(ico(), 54 + 16)],
  ['ICO hidden header', 'ico', mutate(ico(), 54 + 32)],
  ['ICO too many frames', 'ico', ico(Array.from({ length: 9 }, (_, i) => [i + 1, dib(i + 1)]))],
  ['ICO disguised as PNG', 'png', ico()],
]) {
  test('offline inventory rejects either side: ' + name, async () => {
    for (const side of ['before', 'after']) {
      const spec = { filename: 'public/sample.' + ext, before: null, after: null, [side]: data }
      const f = fixture([newPng, spec])
      await assert.rejects(inspect(f), /^Error: Visual inspection blocked$/)
      assert.deepEqual(f.calls, [])
      assert.deepEqual(f.logs, [])
    }
  })
}

for (const [name, change] of Object.entries({
  'absent old icon': f => { delete f.data['/git/blobs/' + f.files[1].sha] },
  'absent new PNG': f => { delete f.data['/git/blobs/' + f.files[0].sha] },
  'missing previous path': f => { delete f.files[3].previous_filename },
  'unaccounted tree path': f => { gitFile(f.data, f.data[newTreePath].tree, 'public/unseen.png', png()) },
  'malformed base64': f => { f.data['/git/blobs/' + f.files[0].sha].content += '!' },
  'noncanonical padding': f => {
    const blob = f.data['/git/blobs/' + f.files[0].sha]
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    blob.content = blob.content.slice(0, -2) + alphabet[alphabet.indexOf(blob.content.at(-2)) + 1] + '='
  },
  'array masquerading as a tree id': f => { f.data['/git/commits/' + base].tree.sha = [baseTree] },
  'unexpected file change count': f => { f.files[0].changes = 1 },
  'wrong hash': f => { f.data['/git/blobs/' + f.files[0].sha].content = mutate(png(), 20).toString('base64') },
  'wrong file ID': f => { f.files[0].sha = other },
  'truncated base tree': f => { f.data[oldTreePath].truncated = true },
  'symlink': f => { f.data[newTreePath].tree[0].mode = '120000' },
  'unexpected patch': f => { f.files[0].patch = 'offline-marker' },
  'unexpected line count': f => { f.files[0].additions = f.pr.additions = 1 },
  'incomplete listing': f => { f.data[pagePath(1)].pop() },
  'wrong head tree': f => { f.data['/git/commits/' + head].tree.sha = other },
})) {
  test('visual coverage fails closed on ' + name, async () => {
    const f = fixture(visualChanges)
    change(f)
    await assert.rejects(inspect(f), /Visual inspection blocked/)
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.calls, [])
    assert.deepEqual(f.states, ['pending', 'error'])
  })
}

test('the offline path cannot skip text, sensitive paths or old-name privacy checks', async () => {
  for (const spec of [
    { filename: 'public/b.png', previous: '.env.local', before: png(), after: png() },
    { filename: 'public/c.png', previous: 'public/c.ico', before: ico(), after: png() },
    { filename: 'unapproved/b.png', before: null, after: png() },
    { filename: 'public/b.ico', previous: 'private/b.ico', before: ico(), after: ico() },
    { filename: 'file.ts', after: 'password' + ' = "offline-marker"\n' },
    { filename: 'x.svg', after: '<svg onload="offline-marker"></svg>\n' },
    { filename: 'file.ts', patch: '@@ -1 +1 @@\n-old\n+contradiction' },
    { filename: '.env.example', before: 'UNREVIEWED=offline-marker\n', after: 'VITE_APP_URL=\n' },
    { filename: 'x.ts', before: protectedKeys[0] + '\n' },
  ]) {
    const f = fixture([newPng, spec])
    await assert.rejects(inspect(f), /^Error: Visual inspection blocked$/)
    await assert.rejects(runGate(f.options))
    assert.deepEqual(f.calls, [])
    assert.doesNotMatch(f.logs.join(' '), /offline-marker|UNREVIEWED|public\//)
  }
})

test('missing, ambiguous and fake visual capability claims never enable review', async () => {
  for (const options of [{ jobs: [] }, { pending: 0 }, { jobs: [['verify (24)', 1], ['verify (26)', 1]] },
  { policyId: null }, { workflowDigest: 'untrusted' }]) await assert.rejects(inspect(fixture([newPng]), options))
  const f = fixture([newPng])
  const plan = await inspect(f)
  Object.assign(f.options, { supportsVision: true, imageReceipts: plan.bindings, visualPlan: plan })
  let submissions = 0
  f.options.review = () => { submissions++; throw new Error('Unexpected review') }
  await assert.rejects(runGate(f.options), /requires visual review/)
  assert.equal(submissions, 0)
  assert.deepEqual(f.states, ['pending', 'error'])
  assert.deepEqual(f.calls, [])
})

test('visual bindings cannot be computed for uncertain PR identity or CI state', async () => {
  for (const change of [
    f => { f.pr.draft = true },
    f => { f.run.pull_requests = [] },
    f => { f.run.conclusion = 'cancelled' },
    f => { f.run.repository = { full_name: 'unknown' } },
    f => { f.run.head_sha = other },
  ]) {
    const f = fixture([newPng])
    change(f)
    await assert.rejects(inspect(f), /Visual inspection blocked/)
  }
})

test('aggregate frame and pixel budgets are enforced across the whole change without sampling', async () => {
  for (const [limit, data] of [[32, png()], [8, png(512)]]) {
    const specs = Array.from({ length: limit + 1 }, (_, i) =>
      ({ filename: 'public/a' + i + '.png', before: null, after: data }))
    assert.equal((await inspect(fixture(specs.slice(0, limit)))).frameCount, limit)
    await assert.rejects(inspect(fixture(specs)), /Visual inspection blocked/)
  }
})

test('the decoder handles split data and every frame of a mixed ICO', () => {
  const frames = decodeRaster('ico', ico([[16, png(16, { split: true })], [8, dib(8)]]))
  assert.deepEqual(frames.map(frame => frame.evidence.encoding), ['png', 'dib32'])
  for (const { png: bytes, evidence } of frames) {
    assert.equal(evidence.rgbaSha256, digest(pattern(evidence.width)))
    assert.equal(digest(bytes), evidence.pngSha256)
    assert.deepEqual(bytes, png(evidence.width))
  }
})

// Platform receipt candidate. Every record below is synthetic. The IDs and the Codex format are real.
const claudeChecksPath = '/commits/' + head + '/check-runs?check_name=Claude%20Code%20Review&filter=all&per_page=100'
const codexReviewsPath = '/pulls/7/reviews?per_page=100'
const codexCommentsPath = '/issues/7/comments?since=2026-01-01T10:00:00Z&per_page=100'
const repoApi = 'https://api.github.com/repos/TokenPeak/peak-app'
const severity = counts => 'Table\n<!-- bughunter-severity: ' + JSON.stringify({ nit: 1, normal: 0, pre_existing: 0, ...counts }) + ' -->'

const actionDraft = readFileSync(new URL('../.github/drafts/peak-claude-review.yml', import.meta.url), 'utf8')
const actionRunsPath = '/actions/workflows/peak-claude-review.yml/runs?event=workflow_dispatch&head_sha=' + base + '&per_page=100'
const actionFilePath = '/contents/.github/workflows/peak-claude-review.yml?ref=' + base
const codexState = (code = {}, security = {}) => '<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ' + JSON.stringify({
  code_review: { commit_sha: head, has_any_findings: false, has_unresolved_findings: false, status: 'completed', ...code },
  security_review: { commit_sha: null, has_any_findings: null, has_unresolved_findings: null, status: null, ...security },
}) + ' -->\n\nSummary'
const codexClean = (sha = head) => "<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues. Nice.\n\n" +
  '**Reviewed commit:** `' + sha.slice(0, 10) + '`\n\nAbout'

// One finished run of the Claude Action workflow, as GitHub would list it.
function actionRecords(data, id = 21, title = 'peak-claude-13-2-' + head) {
  const ownRun = {
    id, run_attempt: 1, event: 'workflow_dispatch', path: '.github/workflows/peak-claude-review.yml',
    head_branch: 'main', head_sha: base, repository: repo, head_repository: repo, display_title: title,
    actor: { type: 'User' }, triggering_actor: { type: 'User' }, run_started_at: '2026-01-01T10:04:00Z',
    status: 'completed', conclusion: 'failure',
  }
  const reviewJobs = [['prepare', 'success', 'Prepare review input'],
  ['review', 'success', 'Check runner isolation', 'Run Claude review', 'Check review answer', 'Require no blocking finding', 'Remove transcripts'],
  ['record', 'failure', 'Refuse approval']].map(([name, conclusion, ...steps]) => ({
    name, run_id: id, run_attempt: 1, head_sha: base, status: 'completed', conclusion,
    steps: steps.map(step => ({ name: step, status: 'completed', conclusion })),
  }))
  const reviewList = { total_count: 3, jobs: reviewJobs }
  Object.assign(data, { ['/actions/runs/' + id]: ownRun, ['/actions/runs/' + id + '/attempts/1/jobs']: reviewList })
  const step = name => reviewJobs[1].steps.find(item => item.name === name)
  const block = () => {
    step('Require no blocking finding').conclusion = reviewJobs[1].conclusion = 'failure'
    reviewJobs[2].conclusion = 'skipped'
  }
  return { ownRun, reviewJobs, reviewList, step, block }
}

function receiptFixture() {
  const f = fixture()
  f.run.run_started_at = '2026-01-01T10:00:00Z'
  const check = {
    id: 31, name: 'Claude Code Review', head_sha: head, url: repoApi + '/check-runs/31', app: { id: 1236702 },
    status: 'completed', conclusion: 'neutral', started_at: '2026-01-01T10:05:00Z', completed_at: '2026-01-01T10:09:00Z',
    pull_requests: [{ number: 7, head: { sha: head }, base: { sha: base } }],
    output: { title: 'Code review complete', text: severity() },
  }
  const codex = { user: { id: 199175422, type: 'Bot' }, performed_via_github_app: { id: 1144995 }, issue_url: repoApi + '/issues/7' }
  // Codex creates the summary once per PR, so it may be older than this CI attempt.
  const summary = { ...structuredClone(codex), id: 41, created_at: '2026-01-01T08:00:00Z', updated_at: '2026-01-01T10:06:02Z', body: codexState() }
  const clean = { ...structuredClone(codex), id: 42, created_at: '2026-01-01T10:06:00Z', updated_at: '2026-01-01T10:06:00Z', body: codexClean() }
  const review = {
    id: 43, user: { id: 199175422, type: 'Bot' }, commit_id: head, state: 'COMMENTED',
    pull_request_url: repoApi + '/pulls/7', submitted_at: '2026-01-01T10:06:00Z', body: 'offline'
  }
  const checks = { total_count: 1, check_runs: [check] }
  const reviews = []
  const comments = [summary, clean]
  Object.assign(f.data, {
    [claudeChecksPath]: checks, [codexReviewsPath]: reviews, [codexCommentsPath]: comments,
    ['/commits/' + head + '/statuses?per_page=100']: []
  })
  const action = actionRecords(f.data)
  const actionRuns = { total_count: 1, workflow_runs: [action.ownRun] }
  Object.assign(f.data, { [actionRunsPath]: actionRuns, [actionFilePath]: fileResponse(actionDraft) })
  const addRun = (id, title) => {
    const extra = actionRecords(f.data, id, title)
    actionRuns.total_count = actionRuns.workflow_runs.push(extra.ownRun)
    return extra
  }
  const read = (get = f.options.get, number = '7') => checkReceipts(reader => findRun(number, reader), get)
  return { ...f, check, review, summary, clean, checks, reviews, comments, action, actionRuns, addRun, read }
}
const receipt = (claude, codex, state = 'error', action = 'PASS') => ({
  state, description: 'claude-code-review ' + claude +
    ', claude-action ' + action + ', codex ' + codex + '. No merge approval.'
})
const noReceipt = { state: 'error', description: 'Platform evidence missing, stale or changed. No merge approval.' }

test('clean platform reviews still give no approval', async () => {
  assert.deepEqual(await receiptFixture().read(), receipt('PASS', 'PASS'))
  const source = readFileSync(new URL('../scripts/pr-gate/receipts.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /'success'|publish|process\.env|method:|Authorization|exitCode = 0/)
  for (const path of ['../scripts/pr-gate/main.mjs', '../scripts/pr-gate/batches.mjs', '../.github/workflows/main-gate.yml']) {
    assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), 'utf8'), /receipts\.mjs/)
  }
})

const marked = 'offline-marker'
for (const [name, change, expected] of [
  ['no Claude check', f => { Object.assign(f.checks, { total_count: 0, check_runs: [] }) }, receipt('INVALID', 'PASS')],
  ['a Claude check from another App', f => { f.check.app.id = 502 }, receipt('INVALID', 'PASS')],
  ['a second App using the same check name', f => {
    f.checks.check_runs.push({ ...f.check, id: 32, url: repoApi + '/check-runs/32', app: { id: 502 } }); f.checks.total_count = 2
  }, receipt('INVALID', 'PASS')],
  ['a Claude check from another repository', f => { f.check.url = f.check.url.replace('peak-app', 'other') }, receipt('INVALID', 'PASS')],
  ['a Claude check on an old commit', f => { f.check.head_sha = other }, receipt('INVALID', 'PASS')],
  ['a Claude check for another PR', f => { f.check.pull_requests[0].number = 8 }, receipt('INVALID', 'PASS')],
  ['a Claude check against another base', f => { f.check.pull_requests[0].base.sha = other }, receipt('INVALID', 'PASS')],
  ['a Claude check without a PR link', f => { f.check.pull_requests = [] }, receipt('INVALID', 'PASS')],
  ['a running Claude check', f => { Object.assign(f.check, { status: 'in_progress', conclusion: null }) }, receipt('INVALID', 'PASS')],
  ['another check by the Claude App', f => { f.check.name = 'Claude Approvals' }, receipt('INVALID', 'PASS')],
  ['a Claude check with a conclusion but no end', f => { f.check.status = 'in_progress' }, receipt('INVALID', 'PASS')],
  ['a Claude check linked to an old head', f => { f.check.pull_requests[0].head.sha = other }, receipt('INVALID', 'PASS')],
  ['a Claude check that ends before it starts', f => { f.check.completed_at = '2026-01-01T10:04:59Z' }, receipt('INVALID', 'PASS')],
  ...['cancelled', 'failure', 'timed_out', 'skipped', 'success', null].map(conclusion =>
    ['Claude conclusion ' + conclusion, f => { f.check.conclusion = conclusion }, receipt('INVALID', 'PASS')]),
  ['a Claude review from before this CI attempt', f => { f.check.started_at = '2026-01-01T10:00:00Z' }, receipt('INVALID', 'PASS')],
  ['an unreadable Claude time', f => { f.check.started_at = 'tomorrow' }, receipt('INVALID', 'PASS')],
  ['a kept clean Claude result', f => { f.check.output = { title: 'Code review skipped — no new changes', text: severity() } }, receipt('INVALID', 'PASS')],
  ['a kept blocking Claude result', f => { f.check.output = { title: 'Code review not repeated — earlier findings still open', text: null } }, receipt('BLOCK', 'PASS', 'failure')],
  ['an Important finding', f => { f.check.output.text = severity({ normal: 1 }) }, receipt('BLOCK', 'PASS', 'failure')],
  ['an Important finding followed by a clean rerun', f => {
    f.checks.check_runs.push({ ...f.check, id: 32, url: repoApi + '/check-runs/32', output: { title: 'Done', text: severity({ normal: 2 }) } })
    f.checks.total_count = 2
  }, receipt('BLOCK', 'PASS', 'failure')],
  ['a hidden further Claude check', f => { f.checks.total_count = 2 }, receipt('INVALID', 'PASS')],
  ...[null, '', 'Table', severity() + '\n', severity() + '\n' + marked, severity({ normal: -1 }), severity({ normal: '0' }), severity({ other: 0 }),
    '<!-- bughunter-severity: {"normal":1,"normal":0,"nit":0,"pre_existing":0} -->', '<!-- bughunter-severity: {"normal":0} -->'].map(text =>
      ['severity text ' + JSON.stringify(text), f => { f.check.output.text = text }, receipt('INVALID', 'PASS')]),
  ['no Codex comments', f => { f.comments.length = 0 }, receipt('PASS', 'INVALID')],
  ...['summary', 'clean'].flatMap(key => [
    ['no Codex ' + key, f => { f.comments.splice(f.comments.indexOf(f[key]), 1) }, receipt('PASS', 'INVALID')],
    ['a Codex ' + key + ' by another account', f => { f[key].user.id = 209825114 }, receipt('PASS', 'INVALID')],
    ['a Codex ' + key + ' by a person', f => { f[key].user.type = 'User' }, receipt('PASS', 'INVALID')],
    ['a Codex ' + key + ' through another App', f => { f[key].performed_via_github_app.id = 15368 }, receipt('PASS', 'INVALID')],
    ['a Codex ' + key + ' without an App', f => { f[key].performed_via_github_app = null }, receipt('PASS', 'INVALID')],
    ['a Codex ' + key + ' from another PR', f => { f[key].issue_url = repoApi + '/issues/8' }, receipt('PASS', 'INVALID')],
    ['an empty Codex ' + key, f => { f[key].body = '' }, receipt('PASS', 'INVALID')],
    ['a quoted Codex ' + key, f => { f[key].body = 'Hi\n' + f[key].body }, receipt('PASS', 'INVALID')],
  ]),
  ['a person posting a Codex receipt through the App', f => { f.clean.user = { id: 1, type: 'User' } }, receipt('PASS', 'INVALID')],
  ['two Codex summaries', f => { f.comments.push({ ...f.summary, id: 44 }) }, receipt('PASS', 'INVALID')],
  ['an old Codex summary', f => { f.summary.updated_at = '2026-01-01T10:00:00Z' }, receipt('PASS', 'INVALID')],
  ['an old Codex receipt', f => { f.clean.created_at = f.clean.updated_at = '2026-01-01T10:00:00Z' }, receipt('PASS', 'INVALID')],
  ['an edited Codex receipt', f => { f.clean.updated_at = '2026-01-01T10:07:00Z' }, receipt('PASS', 'INVALID')],
  ['a Codex receipt for an old commit', f => { f.clean.body = codexClean(other) }, receipt('PASS', 'INVALID')],
  ['a Codex receipt with another verdict', f => { f.clean.body = f.clean.body.replace("Didn't find any", 'Found') }, receipt('PASS', 'INVALID')],
  ...[{ commit_sha: other }, { status: 'in_progress' }, { status: 'failed' }, { has_any_findings: null }, { has_unresolved_findings: null }].map(code =>
    ['Codex state ' + JSON.stringify(code), f => { f.summary.body = codexState(code) }, receipt('PASS', 'INVALID')]),
  ['a Codex state with a repeated key', f => {
    f.summary.body = f.summary.body.replace('"status":"completed"', '"status":"failed","status":"completed"')
  }, receipt('PASS', 'INVALID')],
  ['Codex findings', f => { f.summary.body = codexState({ has_any_findings: true }) }, receipt('PASS', 'BLOCK', 'failure')],
  ['unresolved Codex findings', f => { f.summary.body = codexState({ has_unresolved_findings: true }) }, receipt('PASS', 'BLOCK', 'failure')],
  ['Codex security findings', f => {
    f.summary.body = codexState({}, { commit_sha: head, has_any_findings: true, status: 'completed' })
  }, receipt('PASS', 'BLOCK', 'failure')],
  ['a Codex review with findings', f => { f.reviews.push(f.review) }, receipt('PASS', 'BLOCK', 'failure')],
  ['a Codex rejection', f => { f.reviews.push({ ...f.review, state: 'CHANGES_REQUESTED' }) }, receipt('PASS', 'BLOCK', 'failure')],
  ['older Codex findings on the same commit', f => {
    f.reviews.push({ ...f.review, submitted_at: '2026-01-01T09:00:00Z' })
  }, receipt('PASS', 'BLOCK', 'failure')],
  ['a dismissed Codex review', f => { f.reviews.push({ ...f.review, state: 'DISMISSED' }) }, receipt('PASS', 'INVALID')],
  ['a Codex review with a foreign PR link', f => {
    f.reviews.push({ ...f.review, pull_request_url: repoApi + '/pulls/8' })
  }, receipt('PASS', 'INVALID')],
  ['a Codex review that is no bot review', f => {
    f.reviews.push({ ...f.review, user: { id: 199175422, type: 'User' } })
  }, receipt('PASS', 'INVALID')],
  ['a review list that may be cut', f => { f.reviews.push(...Array(100).fill({ ...f.review, user: { id: 1 } })) }, receipt('PASS', 'INVALID')],
  ['a comment list that may be cut', f => { f.comments.push(...Array(98).fill({ ...f.clean, user: { id: 1 } })) }, receipt('PASS', 'INVALID')],
  ['reviews that cannot be read', f => { f.data[codexReviewsPath] = { message: marked } }, receipt('PASS', 'INVALID')],
  ['comments that cannot be read', f => { f.data[codexCommentsPath] = { message: marked } }, receipt('PASS', 'INVALID')],
  ['a new head', f => { f.pr.head.sha = other }, noReceipt],
  ['a moved dev branch', f => { f.data['/git/ref/heads/dev'].object.sha = other }, noReceipt],
  ['a moved main branch', f => { f.data['/git/ref/heads/main'].object.sha = other }, noReceipt],
  ['a draft', f => { f.pr.draft = true }, noReceipt],
  ['a fork', f => { f.pr.head.repo = { full_name: 'fork/peak-app' } }, noReceipt],
  ['a running CI retry', f => { Object.assign(f.run, { run_attempt: 3, status: 'in_progress', conclusion: null }) }, noReceipt],
  ['a failed Node job', f => { f.jobs[0].conclusion = 'failure' }, noReceipt],
  ['a changed CI workflow', f => { f.data['/contents/.github/workflows/verify.yml?ref=' + merge] = fileResponse(workflow + '#') }, noReceipt],
  ['another CI run than the one asked for', f => {
    f.data['/actions/runs/13'] = f.data['/actions/runs/14'] = { ...f.run, id: 14 }
    f.data[historyPath] = { total_count: 2, workflow_runs: [f.run, f.data['/actions/runs/14']] }
    f.data['/actions/runs/14/attempts/2/jobs'] = { total_count: 2, jobs: f.jobs.map(job => ({ ...job, run_id: 14 })) }
  }, noReceipt],
  ['an unknown CI start', f => { delete f.run.run_started_at }, noReceipt],
  ['an old green on the test merge', f => { f.data[statusPath].push({ context: statusContext, state: 'success' }) }, noReceipt],
  ['an old green on the head', f => {
    f.data['/commits/' + head + '/statuses?per_page=100'].push({ context: statusContext.toUpperCase(), state: 'success' })
  }, noReceipt],
]) {
  test('platform receipts fail closed on ' + name, async () => {
    const f = receiptFixture()
    change(f)
    assert.deepEqual(await f.read(), expected)
  })
}

const actionInvalid = receipt('PASS', 'PASS', 'error', 'INVALID')
const actionBlock = receipt('PASS', 'PASS', 'failure', 'BLOCK')
for (const [name, change, expected = actionInvalid] of [
  ['no run', f => { Object.assign(f.actionRuns, { total_count: 0, workflow_runs: [] }) }],
  ['a run list that may be cut', f => { f.actionRuns.total_count = 2 }],
  ['a missing workflow', f => { delete f.data[actionFilePath] }],
  ['an unreviewed workflow', f => { f.data[actionFilePath] = fileResponse(actionDraft + '#') }],
  ['a run from another branch at the same commit', f => { f.action.ownRun.head_branch = 'dev' }],
  ['a run of another workflow', f => { f.action.ownRun.path = '.github/workflows/other.yml' }],
  ['a run of another repository', f => { f.action.ownRun.head_repository = { full_name: 'fork/peak-app' } }],
  ['a run started by a pull request', f => { f.action.ownRun.event = 'pull_request' }],
  ['a run started by a bot', f => { f.action.ownRun.actor.type = 'Bot' }],
  ['a run repeated by a bot', f => { f.action.ownRun.triggering_actor.type = 'Bot' }],
  ['a run on another base', f => { f.action.ownRun.head_sha = other }],
  ['a run for another head', f => { f.action.ownRun.display_title = 'peak-claude-13-2-' + other }],
  ['a run for an older CI attempt', f => { f.action.ownRun.display_title = 'peak-claude-13-1-' + head }],
  ['a run for another CI run', f => { f.action.ownRun.display_title = 'peak-claude-12-2-' + head }],
  ['a run older than this CI attempt', f => { f.action.ownRun.run_started_at = '2026-01-01T10:00:00Z' }],
  ['a run without a start', f => { delete f.action.ownRun.run_started_at }],
  ['a running review', f => { Object.assign(f.action.ownRun, { status: 'in_progress', conclusion: null }) }],
  ['a cancelled run', f => { f.action.ownRun.conclusion = 'cancelled' }],
  ['a green run', f => { f.action.ownRun.conclusion = 'success' }],
  ['a rerun', f => {
    f.action.ownRun.run_attempt = 2
    f.data['/actions/runs/21/attempts/2/jobs'] = { total_count: 3, jobs: f.action.reviewJobs.map(job => ({ ...job, run_attempt: 2 })) }
  }],
  ['a rerun that the list does not show yet', f => {
    f.data['/actions/runs/21'] = { ...f.action.ownRun, run_attempt: 2 }
  }],
  ['a second clean run for the same CI attempt', f => { f.addRun(22) }],
  ['a second run that has only started', f => { Object.assign(f.addRun(22).ownRun, { status: 'queued', conclusion: null }) }],
  ['too many runs', f => { for (const id of [22, 23, 24]) f.addRun(id, 'peak-claude-13-1-' + head) }],
  ['a run with unreadable jobs', f => { delete f.data['/actions/runs/21/attempts/1/jobs'] }],
  ['a job list that may be cut', f => { f.action.reviewList.total_count = 4 }],
  ['an extra job', f => { f.action.reviewList.total_count = f.action.reviewJobs.push({ ...f.action.reviewJobs[0], name: 'extra' }) }],
  ['two review jobs', f => { f.action.reviewJobs[2].name = 'review' }],
  ['a failed prepare job', f => { f.action.reviewJobs[0].conclusion = 'failure' }],
  ['a record job that passed', f => { f.action.reviewJobs[2].conclusion = 'success' }],
  ['a cancelled review job', f => { f.action.reviewJobs[1].conclusion = 'cancelled' }],
  ['an unfinished review job', f => { f.action.reviewJobs[1].status = 'in_progress' }],
  ['a review job at another commit', f => { f.action.reviewJobs[1].head_sha = other }],
  ['a review job of another run', f => { f.action.reviewJobs[1].run_id = 20 }],
  ['a review job of another attempt', f => { f.action.reviewJobs[1].run_attempt = 2 }],
  ...['Check runner isolation', 'Run Claude review', 'Check review answer', 'Remove transcripts'].flatMap(step => [
    ...['failure', 'skipped', 'cancelled'].map(conclusion =>
      ['step ' + step + ' ' + conclusion, f => { f.action.step(step).conclusion = conclusion }]),
    ['missing step ' + step, f => { f.action.step(step).name = 'Other' }],
    ['repeated step ' + step, f => { f.action.reviewJobs[1].steps.push({ ...f.action.step(step) }) }],
  ]),
  ['a skipped verdict', f => { f.action.step('Require no blocking finding').conclusion = 'skipped' }],
  ['an unfinished verdict', f => { f.action.step('Require no blocking finding').status = 'in_progress' }],
  ['a missing answer', f => { f.action.block(); f.action.step('Check review answer').conclusion = 'failure' }],
  ['a blocking finding', f => { f.action.block() }, actionBlock],
  ['a blocking finding after a failed cleanup', f => { f.action.block(); f.action.step('Remove transcripts').conclusion = 'failure' }, actionBlock],
  ['a blocking finding followed by a clean run', f => { f.action.block(); f.addRun(22) }, actionBlock],
  ['a blocking finding from an earlier CI attempt', f => { f.addRun(20, 'peak-claude-13-1-' + head).block() }, actionBlock],
  ['a clean run for an earlier CI attempt beside the current one', f => { f.addRun(20, 'peak-claude-13-1-' + head) }, receipt('PASS', 'PASS')],
  ['an earlier run whose jobs may hide a finding', f => {
    f.addRun(20, 'peak-claude-13-1-' + head).reviewList.jobs = []
  }],
  ['an earlier blocking run that was rerun', f => {
    const extra = f.addRun(20, 'peak-claude-13-1-' + head)
    extra.ownRun.run_attempt = 2
    f.data['/actions/runs/20/attempts/2/jobs'] = { total_count: 3, jobs: extra.reviewJobs.map(job => ({ ...job, run_attempt: 2 })) }
  }],
  ['a foreign run beside the current one', f => { f.addRun(22).ownRun.head_branch = 'dev' }, receipt('PASS', 'PASS')],
  ['a blocking finding on an older head', f => { f.addRun(20, 'peak-claude-12-1-' + other).block() }, receipt('PASS', 'PASS')],
]) {
  test('the Claude Action record handles ' + name, async () => {
    const f = receiptFixture()
    change(f)
    assert.deepEqual(await f.read(), expected)
  })
}

test('the managed review and the Action run never stand in for each other', async () => {
  const f = receiptFixture()
  Object.assign(f.checks, { total_count: 0, check_runs: [] })
  assert.deepEqual(await f.read(), receipt('INVALID', 'PASS'))
  const g = receiptFixture()
  Object.assign(g.actionRuns, { total_count: 0, workflow_runs: [] })
  assert.deepEqual(await g.read(), actionInvalid)
  // A check named like the managed review but written by GitHub Actions is not the managed review.
  const h = receiptFixture()
  h.check.app.id = 15368
  assert.deepEqual(await h.read(), receipt('INVALID', 'PASS'))
})

test('reviews by others and Codex findings on an earlier commit do not count', async () => {
  const f = receiptFixture()
  f.reviews.push({ ...f.review, commit_id: other }, { ...f.review, user: null }, { ...f.review, user: { id: 1, type: 'User' } })
  f.comments.push({ ...f.summary, user: { id: 1, type: 'User' } }, { ...f.clean, body: codexClean(other) })
  assert.deepEqual(await f.read(), receipt('PASS', 'PASS'))
})

test('a newer run for the same test merge is the one that counts', async () => {
  const f = receiptFixture()
  const newer = { ...f.run, id: 14, run_number: 9, status: 'in_progress', conclusion: null }
  f.data['/actions/runs/14'] = newer
  Object.assign(f.data[historyPath], { total_count: 2, workflow_runs: [f.run, newer] })
  assert.deepEqual(await f.read(), noReceipt)
  Object.assign(newer, { status: 'completed', conclusion: 'success' })
  f.data['/actions/runs/14/attempts/2/jobs'] = { total_count: 2, jobs: f.jobs.map(job => ({ ...job, run_id: 14 })) }
  // The Action review named run 13, so it is too old for run 14.
  assert.deepEqual(await f.read(), receipt('PASS', 'PASS', 'error', 'INVALID'))
})

test('a complete CI retry needs new reviews from both vendors', async () => {
  const f = receiptFixture()
  Object.assign(f.run, { run_attempt: 3, run_started_at: '2026-01-01T11:00:00Z' })
  f.data['/actions/runs/13/attempts/3/jobs'] = { total_count: 2, jobs: f.jobs.map(job => ({ ...job, run_attempt: 3 })) }
  f.data[codexCommentsPath.replace('T10', 'T11')] = f.comments
  assert.deepEqual(await f.read(), receipt('INVALID', 'INVALID', 'error', 'INVALID'))
})

test('an invalid PR number is refused before anything is read', async () => {
  const f = receiptFixture()
  const reads = []
  for (const number of [undefined, '', '0', '-1', '7/../8', '7?x', '1e9', ' 7']) {
    assert.deepEqual(await f.read(path => { reads.push(path) }, number ?? null), noReceipt)
  }
  assert.deepEqual(reads, [])
})

test('the receipt command reads anonymously, prints one fixed line and never exits with zero', t => {
  const folder = mkdtempSync(join(tmpdir(), 'peak-receipts-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const [data, requests, preload] = ['data.json', 'requests', 'offline.mjs'].map(name => join(folder, name))
  // The double answers from the synthetic records and never reaches a network.
  writeFileSync(preload, `import { appendFileSync, readFileSync } from 'node:fs'
const data = JSON.parse(readFileSync(${JSON.stringify(data)}, 'utf8'))
globalThis.fetch = async (url, options) => {
  appendFileSync(${JSON.stringify(requests)}, JSON.stringify([url, options.method ?? 'GET', options.headers]) + '\\n')
  const body = data[url.replace(${JSON.stringify(repoApi)}, '')]
  return body ? Response.json(body) : new Response('${marked}', { status: 403 })
}`)
  const start = (records, ...args) => {
    writeFileSync(data, JSON.stringify(records))
    writeFileSync(requests, '')
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, 'scripts/pr-gate/receipts.mjs', ...args], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 10000, env: { PATH: process.env.PATH, GITHUB_TOKEN: marked },
    })
    assert.equal(result.status, 1)
    assert.equal(result.stderr, '')
    const sent = readFileSync(requests, 'utf8')
    assert.ok(!sent.includes(marked))
    const calls = sent.split('\n').filter(Boolean).map(line => JSON.parse(line))
    assert.ok(calls.every(([url, method, headers]) => url.startsWith(repoApi + '/') && method === 'GET' &&
      Object.keys(headers).join() === 'Accept'))
    // An anonymous caller gets 60 requests an hour.
    assert.ok(calls.length <= 50, calls.length + ' requests')
    return result.stdout
  }
  const f = receiptFixture()
  assert.equal(start(f.data, '7'), 'error: ' + receipt('PASS', 'PASS').description + '\n')
  f.reviews.push({ ...f.review, body: marked })
  assert.equal(start(f.data, '7'), 'failure: ' + receipt('PASS', 'BLOCK').description + '\n')
  for (const [records, ...args] of [[{}, '7'], [f.data], [f.data, '8']]) {
    assert.equal(start(records, ...args), 'error: ' + noReceipt.description + '\n')
  }
})

test('a change between both reads is seen, a later one is not', async () => {
  for (const change of [
    f => { f.pr.head.sha = other }, f => { f.data['/git/ref/heads/main'].object.sha = other },
    f => {
      f.run.run_attempt = 3
      f.data['/actions/runs/13/attempts/3/jobs'] = { total_count: 2, jobs: f.jobs.map(job => ({ ...job, run_attempt: 3 })) }
    },
    f => { f.check.output.text = severity({ normal: 1 }) },
    f => { f.reviews.push(f.review) }, f => { f.action.block() }, f => { f.addRun(22) }, f => { f.data[statusPath].push({ context: statusContext, state: 'success' }) },
  ]) {
    const f = receiptFixture()
    let runs = 0
    assert.deepEqual(await f.read(path => {
      if (path === '/actions/runs/13' && ++runs === 3) change(f)
      return f.options.get(path)
    }), noReceipt)
  }
  // The old-green race stays open here. This is one reason why no result approves.
  const late = receiptFixture()
  const result = await late.read()
  late.pr.head.sha = other
  assert.deepEqual(result, receipt('PASS', 'PASS'))
  assert.deepEqual(await late.read(), noReceipt)
})

test('vendor text and transport errors never reach the result', async () => {
  const f = receiptFixture()
  f.check.output = { title: marked, text: marked + '\n::error::' + marked + '\n' + severity() }
  f.clean.body += marked
  assert.deepEqual(await f.read(), receipt('PASS', 'PASS'))
  assert.deepEqual(await f.read(() => { throw new Error(marked) }), noReceipt)
})

test('the gate process sends no request outside its trusted context and prints only fixed text', t => {
  const folder = mkdtempSync(join(tmpdir(), 'peak-gate-context-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const [eventPath, requests, preload] = ['event.json', 'requests', 'offline.mjs'].map(name => join(folder, name))
  // The double records a request and never reaches a network.
  writeFileSync(preload, `import { appendFileSync } from 'node:fs'
globalThis.fetch = async url => { appendFileSync(${JSON.stringify(requests)}, url + '\\n'); throw new Error('${marked}') }`)
  const event = { action: 'completed', workflow_run: fixture().options.run, repository: { default_branch: 'main', id: 99 } }
  const trusted = {
    GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_run', GITHUB_REPOSITORY: repo.full_name, GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true', GITHUB_SHA: base, GITHUB_WORKFLOW_SHA: base, GITHUB_RUN_ID: '5', GITHUB_REPOSITORY_ID: '99',
    GITHUB_WORKFLOW_REF: 'TokenPeak/peak-app/.github/workflows/main-gate.yml@refs/heads/main', GITHUB_TOKEN: marked, GITHUB_EVENT_PATH: eventPath,
  }
  const start = (env = {}, change = {}) => {
    writeFileSync(requests, '')
    writeFileSync(eventPath, JSON.stringify({ ...event, ...change }))
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, 'scripts/pr-gate/main.mjs'], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 10000, env: { PATH: process.env.PATH, ...trusted, ...env },
    })
    assert.equal(result.status, 1)
    assert.equal(result.stdout + result.stderr, 'Main gate did not pass. Merge authorization is disabled in this workflow.\n')
    return readFileSync(requests, 'utf8')
  }
  // Positive control: only the trusted context gets as far as a request.
  assert.equal(start(), repoApi + '/pulls/7\n')
  for (const env of [
    { GITHUB_ACTIONS: '' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_EVENT_NAME: 'pull_request_target' },
    { GITHUB_REPOSITORY: 'fork/peak-app' }, { GITHUB_REF: 'refs/heads/dev' }, { GITHUB_REF_PROTECTED: 'false' },
    { GITHUB_WORKFLOW_SHA: other }, { GITHUB_WORKFLOW_REF: trusted.GITHUB_WORKFLOW_REF.replace('main-gate', 'verify') },
    { GITHUB_RUN_ID: 'x' }, { GITHUB_REPOSITORY_ID: '98' },
  ]) assert.equal(start(env), '', JSON.stringify(env))
  for (const change of [{ action: 'in_progress' }, { action: 'deleted' }, { repository: { default_branch: 'dev', id: 99 } },
  { workflow_run: { ...event.workflow_run, head_branch: 'feature' } }, { workflow_run: { ...event.workflow_run, event: 'push' } }]) {
    assert.equal(start({}, change), '', JSON.stringify(change).slice(0, 60))
  }
})

// Claude Action candidate. Every platform record and answer below is synthetic. No model runs.
const reviewEnv = {
  GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: repo.full_name,
  GITHUB_REF: 'refs/heads/main', GITHUB_REF_PROTECTED: 'true', GITHUB_SHA: base, GITHUB_WORKFLOW_SHA: base,
  GITHUB_WORKFLOW_REF: 'TokenPeak/peak-app/.github/workflows/peak-claude-review.yml@refs/heads/main',
  GITHUB_RUN_ID: '21', GITHUB_RUN_ATTEMPT: '1', VERIFY_RUN_ID: '13', VERIFY_ATTEMPT: '2', PR_HEAD_SHA: head,
  PEAK_CLAUDE_MODEL: 'claude-offline-model', PEAK_VERIFY_SHA256: digest(workflow),
}

function actionFixture(specs) {
  const f = fixture(specs)
  const { ownRun } = actionRecords(f.data)
  Object.assign(ownRun, { status: 'in_progress', conclusion: null })
  f.data['/commits/' + head + '/statuses?per_page=100'] = []
  const prepare = (change = {}) => prepareReview(readRequest({ ...reviewEnv, ...change }), f.options.get)
  return { ...f, ownRun, prepare }
}

test('the Claude Action runs only from protected main with a complete configuration', () => {
  assert.equal(readRequest(reviewEnv).base, base)
  for (const change of [
    { GITHUB_ACTIONS: undefined }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_EVENT_NAME: 'pull_request_target' },
    { GITHUB_EVENT_NAME: 'issue_comment' }, { GITHUB_REPOSITORY: 'fork/peak-app' }, { GITHUB_REF: 'refs/heads/dev' },
    { GITHUB_REF_PROTECTED: 'false' }, { GITHUB_WORKFLOW_SHA: other },
    { GITHUB_WORKFLOW_REF: 'TokenPeak/peak-app/.github/workflows/verify.yml@refs/heads/main' },
    { GITHUB_RUN_ID: '0' }, { GITHUB_RUN_ATTEMPT: '' }, { VERIFY_RUN_ID: '13/../14' }, { VERIFY_ATTEMPT: undefined }, { VERIFY_ATTEMPT: '0' }, { PR_HEAD_SHA: 'dev' },
  ]) assert.throws(() => readRequest({ ...reviewEnv, ...change }), /Untrusted execution context/)
  for (const change of [{ GITHUB_RUN_ATTEMPT: '2' }, { RUNNER_DEBUG: '1' }, { ACTIONS_STEP_DEBUG: 'true' }, { ACTIONS_RUNNER_DEBUG: 'true' }]) {
    assert.throws(() => readRequest({ ...reviewEnv, ...change }), /Rerun or debug logging/)
  }
  for (const change of [{ PEAK_CLAUDE_MODEL: undefined }, { PEAK_CLAUDE_MODEL: 'claude-opus-latest' },
  { PEAK_CLAUDE_MODEL: 'claude-x --tools Bash' }, { PEAK_CLAUDE_MODEL: 'gpt-offline' }, { PEAK_VERIFY_SHA256: '' }]) {
    assert.throws(() => readRequest({ ...reviewEnv, ...change }), /Missing review configuration/)
  }
})

for (const [name, change] of Object.entries({
  'a new head': f => { f.pr.head.sha = other },
  'a moved dev branch': f => { f.data['/git/ref/heads/dev'].object.sha = other },
  'a new base': f => { f.data['/git/ref/heads/main'].object.sha = other },
  'a retargeted pull request': f => { f.pr.base.ref = 'dev' },
  'a draft': f => { f.pr.draft = true },
  'a closed pull request': f => { f.pr.state = 'closed' },
  'a fork': f => { f.pr.head.repo = { full_name: 'fork/peak-app' } },
  'another test merge': f => { f.pr.merge_commit_sha = other },
  'changed content': f => { f.data['/git/commits/' + head].tree.sha = baseTree },
  'a running CI retry': f => { Object.assign(f.run, { run_attempt: 3, status: 'in_progress', conclusion: null }) },
  'a newer CI run': f => {
    f.data[historyPath].workflow_runs.push({ ...f.run, id: 14, run_number: 9 })
    f.data[historyPath].total_count = 2
  },
  'a failed Node job': f => { f.jobs[1].conclusion = 'failure' },
  'a changed CI workflow': f => { f.data['/contents/.github/workflows/verify.yml?ref=' + merge] = fileResponse(workflow + '#') },
  'an earlier green on the test merge': f => { f.data[statusPath].push({ context: statusContext.toUpperCase(), state: 'success' }) },
  'a revoked green on the head': f => {
    f.data['/commits/' + head + '/statuses?per_page=100'].push(
      { context: statusContext, state: 'error' }, { context: statusContext, state: 'success' })
  },
  'a status history that may be cut': f => { f.data[statusPath].push(...Array(100).fill({ context: 'x', state: 'pending' })) },
  'a bot that started the review': f => { f.ownRun.triggering_actor.type = 'Bot' },
  'a review run from another branch': f => { f.ownRun.head_branch = 'dev' },
  'a review run of another workflow': f => { f.ownRun.path = '.github/workflows/other.yml' },
  'a review run for another head': f => { f.ownRun.display_title = 'peak-claude-13-2-' + other },
  'a review run for another CI attempt': f => { f.ownRun.display_title = 'peak-claude-13-1-' + head },
  'a repeated review run': f => { f.ownRun.run_attempt = 2 },
  'a finished CI retry': f => {
    f.run.run_attempt = 3
    f.data['/actions/runs/13/attempts/3/jobs'] = { total_count: 2, jobs: f.jobs.map(job => ({ ...job, run_attempt: 3 })) }
  },
})) {
  test('the Claude Action prepares no review for ' + name, async () => {
    const f = actionFixture()
    await f.prepare()
    change(f)
    await assert.rejects(f.prepare())
  })
}

test('the review ID changes with the CI jobs, review run and model', async () => {
  const f = actionFixture()
  const ids = [await f.prepare(), await f.prepare({ PEAK_CLAUDE_MODEL: 'claude-other-model' })]
  f.jobs[0].id++
  ids.push(await f.prepare())
  f.data['/actions/runs/22'] = { ...f.ownRun, id: 22 }
  ids.push(await f.prepare({ GITHUB_RUN_ID: '22' }))
  for (const { review_id: id, files, prompt } of ids) {
    assert.match(id, /^[0-9a-f]{64}$/)
    assert.equal(files, 1)
    assert.ok(prompt.includes('Copy this reviewId exactly: ' + id + '\n'))
  }
  assert.equal(new Set(ids.map(item => item.review_id)).size, 4)
})

test('changes that need several batches or an image review are refused before any review', async () => {
  await assert.rejects(actionFixture(changes(40)).prepare(), /Change too large/)
  await assert.rejects(actionFixture([{ filename: 'public/a.png', before: null, after: Buffer.from('x') }]).prepare(), /visual review/)
})

test('the Claude Action draft stays inert and keeps the credential in one isolated job', () => {
  assert.match(actionDraft, /^on:\n {2}workflow_dispatch:\n/m)
  assert.doesNotMatch(actionDraft, /pull_request_target|pull_request:|issue_comment|: write|continue-on-error|id-token/)
  // Nothing may keep or forward the transcript.
  assert.doesNotMatch(actionDraft, /upload-artifact|actions\/cache|execution_file|GITHUB_STEP_SUMMARY/)
  assert.match(actionDraft, /^run-name: peak-claude-\$\{\{ inputs\.verify_run \}\}-\$\{\{ inputs\.verify_attempt \}\}-\$\{\{ inputs\.head_sha \}\}$/m)
  assert.match(actionDraft, /^permissions: \{\}$/m)
  // Pinned to the commit whose declared interface was checked. A tag could move.
  assert.deepEqual(actionDraft.match(/claude-code-action@.*/g), ['claude-code-action@bbf0250c9672175517039bce8e01e0ec1dfc7b23 # v1.0.298'])
  // The reference resolves now, so no live workflow may reach the action, its credential or the checker.
  const workflows = new URL('../.github/workflows/', import.meta.url)
  for (const name of readdirSync(workflows)) {
    assert.doesNotMatch(readFileSync(new URL(name, workflows), 'utf8'), /claude-code-action|CLAUDE_CODE_OAUTH_TOKEN|claude-action\.mjs/, name)
  }
  for (const [, reference] of actionDraft.matchAll(/uses: actions\/[\w-]+@(\S+)/g)) assert.match(reference, /^[0-9a-f]{40}$/)
  const [prepare, review, record] = actionDraft.split(/^ {2}(?:prepare|review|record):\n/m).slice(1)
  assert.deepEqual(actionDraft.match(/secrets\.\w+/g), ['secrets.CLAUDE_CODE_OAUTH_TOKEN'])
  assert.match(review, /claude_code_oauth_token: \$\{\{ secrets\.CLAUDE_CODE_OAUTH_TOKEN \}\}\n/)
  assert.match(review, /environment: peak-claude-review\n/)
  assert.match(review, /github_token: \$\{\{ github\.token \}\}\n/)
  assert.doesNotMatch(review, /actions\/checkout|scripts\//)
  const steps = review.split(/^ {6}- /m).slice(1)
  assert.deepEqual(steps.map(step => step.split('\n')[0]),
    ['name: Check runner isolation', 'name: Run Claude review', 'name: Check review answer', 'name: Require no blocking finding', 'name: Remove transcripts'])
  assert.doesNotMatch(steps[0] + steps[3] + steps[4], /\$\{\{|secrets/)
  assert.doesNotMatch(steps[2], /secrets/)
  assert.match(steps[1], /env:\n {10}ACTIONS_STEP_DEBUG: "false"\n/)
  assert.deepEqual(actionDraft.match(/\bif: .*/g).slice(1), ['if: always()', 'if: always()'])
  assert.match(record, /^ {4}needs: review\n {4}if: always\(\)\n/m)
  assert.match(steps[4], /if: always\(\)\n/)
  const inputs = steps[1].split(/^ {8}with:\n/m)[1].matchAll(/^ {10}(\w+):/gm)
  assert.deepEqual([...inputs].map(([, name]) => name), ['claude_code_oauth_token', 'github_token', 'prompt', 'claude_args'])
  assert.doesNotMatch(prepare + record, /secrets\.|environment:/)
  assert.match(prepare, /ref: \$\{\{ github\.sha \}\}\n/)
  assert.match(prepare, /github\.ref == 'refs\/heads\/main' && github\.ref_protected/)
  // Untrusted text reaches shells only through the environment.
  for (const [, command] of actionDraft.matchAll(/ run: (.*)/g)) assert.doesNotMatch(command, /\$\{\{/)
  assert.throws(() => readFileSync(new URL('../.github/workflows/peak-claude-review.yml', import.meta.url)))
})

// Any expression in env, with, run or outputs can end up in a public log. List every allowed one.
function assertNoAnswerChannel(text) {
  assert.deepEqual([...new Set(Array.from(text.matchAll(/\$\{\{\s*(.*?)\s*\}\}/gs), ([, value]) => value))].sort(), [
    'github.sha', 'github.token', 'inputs.head_sha', 'inputs.verify_attempt', 'inputs.verify_run',
    'needs.prepare.outputs.args', 'needs.prepare.outputs.files', 'needs.prepare.outputs.prompt', 'needs.prepare.outputs.review_id',
    'secrets.CLAUDE_CODE_OAUTH_TOKEN', 'steps.prepare.outputs.args', 'steps.prepare.outputs.files',
    'steps.prepare.outputs.prompt', 'steps.prepare.outputs.review_id', 'vars.PEAK_CLAUDE_MODEL', 'vars.PEAK_VERIFY_SHA256',
  ])
  assert.doesNotMatch(text, /steps\.claude|REVIEW_ANSWER|claude-action\.mjs record/)
  // The answer is read in one step, which prints two fixed lines.
  assert.equal(text.match(/structured_output/g).length, 1)
  assert.deepEqual(text.match(/console\..*/g), ["console.log('The review answer is valid.')", "console.log('No valid review answer.')"])
  const [prepare, review, record] = text.split(/^ {2}(?:prepare|review|record):\n/m).slice(1)
  assert.equal(text.match(/^ *outputs:/gm).length, 1)
  assert.match(prepare, /^ {4}outputs:\n/m)
  assert.doesNotMatch(review, /GITHUB_(?:OUTPUT|ENV|STATE)/)
  assert.match(record, /^ {4}if: always\(\)\n/m)
  assert.doesNotMatch(record.replace(/^ {4}if: always\(\)\n/m, ''), /\$\{\{|uses:|env:|with:|\bif:/)
  assert.match(record, /^ {4}permissions: \{\}\n/m)
}

test('no part of the Claude Action draft can hand the raw answer to another job', () => {
  assertNoAnswerChannel(actionDraft)
  const add = (after, text) => {
    assert.equal(actionDraft.split(after).length, 2, after)
    return actionDraft.replace(after, () => after + text)
  }
  const reviewName = '    name: review\n'
  const refuse = '      - name: Refuse approval\n'
  for (const draft of [
    add(reviewName, '    outputs:\n      answer: ${{ steps.claude.outputs.structured_output }}\n'),
    add(reviewName, '    outputs:\n      other: ${{ steps.claude.outputs.result }}\n'),
    add(reviewName, '    outputs:\n      other: ${{ toJSON(steps) }}\n'),
    add(reviewName, '    outputs:\n      fixed: value\n'),
    add(refuse, '        env:\n          REVIEW_ANSWER: ${{ needs.review.outputs.answer }}\n'),
    add(refuse, '        env:\n          OTHER: ${{ toJSON(needs) }}\n'),
    add(refuse, '        if: success()\n'),
    add('          left=$(files -print)\n', '          cat "$RUNNER_TEMP"/*.json >> "$GITHUB_OUTPUT"\n'),
    add("            if (!isValid) throw new Error()\n", '            console.log(answer)\n'),
    actionDraft.replace('          exit 1\n', () => '          node scripts/pr-gate/claude-action.mjs record\n'),
    actionDraft.replace(/( {4}name: record\n[\s\S]*)permissions: \{\}/, '$1permissions: read-all'),
  ]) {
    assert.notEqual(draft, actionDraft)
    assert.throws(() => assertNoAnswerChannel(draft), assert.AssertionError)
  }
})

test('the record entry always fails with fixed text, even when an answer is supplied', t => {
  const marker = 'offline-answer-marker'
  const answers = [marker, '::error::' + marker, undefined]
  for (const answer of answers) {
    const step = runDraftStep(t, 'Refuse approval', undefined, { REVIEW_ANSWER: answer })
    assert.equal(step.status, 1)
    assert.equal(step.stdout + step.stderr, 'Nothing was approved.\n')
    // The checker has no record command either. It stops before any request.
    const direct = spawnSync(process.execPath, ['scripts/pr-gate/claude-action.mjs', 'record'], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 10000,
      env: { PATH: process.env.PATH, ...reviewEnv, REVIEW_ANSWER: answer },
    })
    assert.equal(direct.status, 1)
    assert.equal(direct.stdout + direct.stderr, 'Claude Action candidate did not approve. It never authorizes a merge.\n')
  }
})

test('Claude gets no tools, and the prompt carries the exact patch', async () => {
  const prepared = await actionFixture().prepare()
  assert.match(prepared.args, /^--model claude-offline-model --tools "" --disallowedTools "mcp__\*" --restricted --strict-mcp-config --setting-sources user --no-session-persistence --json-schema '\{[^']*\}'$/)
  assert.ok(prepared.prompt.includes('+new0'))
  assert.match(prepared.prompt, /"manifestId":"[0-9a-f]{64}"/)
})

// Runs the exact shell text of the draft against a fake runner. No action and no model.
function runDraftStep(t, name, setup = () => { }, change = {}) {
  const root = mkdtempSync(join(tmpdir(), 'peak-runner-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const [home, workspace, temp] = ['home', 'work', 'temp'].map(part => join(root, part))
  for (const path of [home, workspace, temp, join(temp, '_runner_file_commands'), join(temp, '_github_workflow')]) mkdirSync(path)
  const body = actionDraft.split('- name: ' + name + '\n')[1].split('run: |\n')[1]
  const lines = body.split('\n')
  const end = lines.findIndex(line => !line.startsWith(' '.repeat(10)))
  const script = join(temp, 'step.sh')
  writeFileSync(script, lines.slice(0, end).map(line => line.slice(10)).join('\n') + '\n')
  setup({ home, workspace, temp })
  const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', script], {
    encoding: 'utf8', timeout: 10000,
    env: {
      PATH: process.env.PATH, HOME: home, GITHUB_WORKSPACE: workspace, RUNNER_TEMP: temp,
      RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_RUN_ATTEMPT: '1', ...change
    },
  })
  return { ...result, home, temp }
}

test('the isolation step passes only on an empty first-attempt runner without debug logging', t => {
  const step = (setup, change) => runDraftStep(t, 'Check runner isolation', setup, change)
  const clean = step()
  assert.equal(clean.status, 0, clean.stdout + clean.stderr)
  for (const [reason, change] of [
    ['runner', { RUNNER_ENVIRONMENT: 'self-hosted' }], ['rerun', { GITHUB_RUN_ATTEMPT: '2' }],
    ['debug logging', { RUNNER_DEBUG: '1' }], ['debug logging', { ACTIONS_STEP_DEBUG: 'true' }],
    ['debug logging', { ACTIONS_RUNNER_DEBUG: 'true' }], ['workspace', { GITHUB_WORKSPACE: '/missing-workspace' }],
    ['Claude environment', { CLAUDE_CONFIG_DIR: '/tmp' }], ['Claude environment', { ANTHROPIC_BASE_URL: 'https://example.invalid' }],
  ]) {
    const result = step(undefined, change)
    assert.notEqual(result.status, 0, reason)
    assert.ok(result.stdout.includes('Not isolated: ' + reason), result.stdout)
  }
  for (const [reason, setup] of [
    ['workspace', ({ workspace }) => writeFileSync(join(workspace, '.mcp.json'), '{}')],
    ['workspace', ({ workspace }) => mkdirSync(join(workspace, '.claude'))],
    ['Claude settings', ({ home }) => mkdirSync(join(home, '.claude'))],
    ['Claude settings', ({ home }) => writeFileSync(join(home, '.claude.json'), '{}')],
    ['Claude settings', ({ home }) => symlinkSync('/missing-settings', join(home, '.claude'))],
  ]) {
    const result = step(setup)
    assert.notEqual(result.status, 0, reason)
    assert.ok(result.stdout.includes('Not isolated: ' + reason), result.stdout)
  }
})

test('the answer step follows the rules of the gate and prints only fixed text', t => {
  const marker = 'offline-answer-marker'
  const id = 'e'.repeat(64)
  const answer = { reviewId: id, complete: true, verdict: 'PASS', reviewedFiles: [2, 1], findings: [] }
  const result = { type: 'result', subtype: 'success', is_error: false, structured_output: answer }
  const run = (content, change = {}) => {
    const step = runDraftStep(t, 'Check review answer', ({ temp }) => {
      // A marker left by anything else must not count.
      writeFileSync(join(temp, 'peak-no-blocker'), '')
      if (content !== undefined) writeFileSync(join(temp, 'claude-execution-output.json'), content)
    }, { REVIEW_ID: id, FILE_COUNT: '2', ...change })
    assert.equal(step.stderr, '')
    assert.equal(step.stdout, step.status === 0 ? 'The review answer is valid.\n' : 'No valid review answer.\n')
    const hasMarker = existsSync(join(step.temp, 'peak-no-blocker'))
    assert.ok(step.status === 0 || !hasMarker)
    return step.status !== 0 ? 'INVALID' : hasMarker ? 'PASS' : 'BLOCK'
  }
  const wrap = message => JSON.stringify([{ type: 'assistant', text: marker }, message])
  const finding = { ...issue, severity: 'P2' }
  const expected = []
  // The inline copy must agree with assessReport on every answer.
  for (const change of [{}, { findings: [finding] }, { findings: [finding, issue] }, { findings: [{ ...issue, severity: 'P0' }] }, { verdict: 'BLOCK' },
  { verdict: 'INCOMPLETE' }, { verdict: marker }, { complete: false }, { reviewId: 'f'.repeat(64) }, { receipt: 'genuine' },
  { reviewedFiles: [1] }, { reviewedFiles: [1, 1] }, { reviewedFiles: [1, 3] }, { reviewedFiles: [1, 2, 2] }, { reviewedFiles: ['1', 2] },
  { reviewedFiles: null }, { findings: null }, { findings: {} }, { findings: [null] }, { findings: [{ ...finding, file: 3 }] }, { findings: [{ ...finding, line: 0 }] },
  { findings: [{ ...finding, severity: 'P4' }] }, { findings: [{ ...finding, category: marker }] }, { findings: [{ ...finding, note: marker }] }]) {
    const changed = { ...answer, ...change }
    let verdict = 'INVALID'
    try { verdict = assessReport(changed, { id, first: 1, count: 2 }).passed ? 'PASS' : 'BLOCK' } catch { /* invalid */ }
    expected.push(verdict)
    assert.equal(run(wrap({ ...result, structured_output: changed })), verdict, JSON.stringify(change))
  }
  assert.deepEqual(expected.slice(0, 6), ['PASS', 'PASS', 'BLOCK', 'BLOCK', 'BLOCK', 'INVALID'])
  assert.ok(expected.slice(5).every(verdict => verdict === 'INVALID'))
  for (const change of [{ subtype: 'error_max_turns' }, { is_error: true }, { is_error: undefined }, { error: marker },
  { stop_reason: 'max_tokens' }, { permission_denials: [marker] }, { structured_output: undefined }, { structured_output: marker }]) {
    assert.equal(run(wrap({ ...result, ...change })), 'INVALID', JSON.stringify(change))
  }
  for (const content of [undefined, '', marker, 'null', '[]', '{}', JSON.stringify(result), JSON.stringify([result, result]),
    JSON.stringify([result, { type: 'assistant' }]), wrap(result).slice(0, -1)]) {
    assert.equal(run(content), 'INVALID', String(content).slice(0, 60))
  }
  for (const change of [{ REVIEW_ID: '' }, { REVIEW_ID: marker }, { FILE_COUNT: '' }, { FILE_COUNT: '0' }, { FILE_COUNT: '3' }]) {
    assert.equal(run(wrap(result), change), 'INVALID', JSON.stringify(change))
  }
  // A broken setup stays invalid even if the answer repeats it.
  const echo = change => wrap({ ...result, structured_output: { ...answer, ...change } })
  assert.equal(run(echo({ reviewId: '' }), { REVIEW_ID: '' }), 'INVALID')
  assert.equal(run(echo({ reviewedFiles: [] }), { FILE_COUNT: '' }), 'INVALID')
})

test('the verdict step passes only with the marker of the answer step', t => {
  const name = 'Require no blocking finding'
  const blocked = runDraftStep(t, name)
  assert.equal(blocked.status, 1)
  assert.equal(blocked.stdout + blocked.stderr, 'Claude blocked this change.\n')
  assert.equal(runDraftStep(t, name, ({ temp }) => writeFileSync(join(temp, 'peak-no-blocker'), '')).status, 0)
})

test('the cleanup step removes transcripts whatever their name and fails when it cannot', t => {
  const marker = 'synthetic transcript'
  const { status, stdout, stderr, home, temp } = runDraftStep(t, 'Remove transcripts', ({ home, temp }) => {
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
    mkdirSync(join(temp, 'nested'))
    for (const path of [join(home, '.claude', 'projects', 'a.jsonl'), join(home, '.claude.json'),
    join(temp, 'execution output.json'), join(temp, '-renamed'), join(temp, 'nested', '.hidden')]) writeFileSync(path, marker)
    writeFileSync(join(temp, '_runner_file_commands', 'set_output'), 'runner')
    writeFileSync(join(temp, '_github_workflow', 'event.json'), '{}')
  })
  assert.equal(status, 0, stdout + stderr)
  assert.doesNotMatch(stdout + stderr, /synthetic/)
  assert.deepEqual(readdirSync(home), [])
  assert.deepEqual(readdirSync(temp, { recursive: true }).sort(), ['_github_workflow', '_github_workflow/event.json',
    '_runner_file_commands', '_runner_file_commands/set_output', 'nested', 'step.sh'])
  // A removal that reports success without deleting must still fail the step.
  const bin = mkdtempSync(join(tmpdir(), 'peak-fake-rm-'))
  t.after(() => rmSync(bin, { recursive: true, force: true }))
  writeFileSync(join(bin, 'rm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const stuck = runDraftStep(t, 'Remove transcripts', ({ temp }) => writeFileSync(join(temp, 'kept.json'), marker),
    { PATH: bin + delimiter + process.env.PATH })
  assert.notEqual(stuck.status, 0)
  assert.match(stuck.stdout, /Temporary files remain/)
})
