// Only pure synthetic data builders from the screened snapshot. No test registration or custom reviewers.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { digest } from './subject/scripts/pr-gate/manifest.mjs'
const workflow = readFileSync(new URL('./subject/.github/workflows/verify.yml', import.meta.url), 'utf8')
const base = 'a'.repeat(40)
const head = 'b'.repeat(40)
const merge = 'c'.repeat(40)
const other = 'd'.repeat(40)
const repo = { full_name: 'TokenPeak/peak-app' }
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
  return { run, base, expectedDigest:digest(workflow), pullPath:'/pulls/7', jobPath:'/actions/runs/13/attempts/2/jobs',
    statesPath:statusPath, values:new Map(Object.entries(data)), files, pr }
}
export function historicalData(kind) {
  if (kind==='pages') return fixture(changes(201,800))
  if (kind==='utf8') return fixture(changes(3).map(file=>({...file,after:'字'.repeat(17500)+'\n'})))
  if (kind==='file-ops') {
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
    return f
  }
  if(kind==='other-pr') {
    const f=fixture()
    const group=f.values.get(historyPath)
    group.total_count++
    group.workflow_runs.push({...f.run,id:16,run_number:10,display_title:'another PR'})
    return f
  }
  throw Error('No such offline fixture')
}
