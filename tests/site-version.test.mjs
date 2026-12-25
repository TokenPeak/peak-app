import assert from 'node:assert/strict'
import test from 'node:test'
import { countUpdates, fetchUpdates, resolveSiteVersion } from '../scripts/site-version.mjs'
import { formatVersionLabel } from '../scripts/version.ts'

const config = { initialVersion: '1.0.2', localVersion: '1.0.1' }
const commit = 'a'.repeat(40)
const hosted = (environment, ref) => ({
  VERCEL: '1', VERCEL_ENV: environment, VERCEL_GIT_COMMIT_REF: ref, VERCEL_GIT_COMMIT_SHA: commit,
  VERCEL_GIT_PROVIDER: 'github', VERCEL_GIT_REPO_OWNER: 'sample', VERCEL_GIT_REPO_SLUG: 'app',
})
const empty = '# Changelog\n\n## Unreleased\n'
const pendingFix = empty + '\n### Fixed\n\n- Two\n'
const first = '\n## 1.0.2 - 2026-12-20\n\n### Added\n\n- One\n'
const released = (version, group, text) => `\n## ${version} - 2026-12-21\n\n### ${group}\n\n- ${text}\n`

test('local builds keep the local label and hosted builds cannot fall back to it', () => {
  assert.equal(formatVersionLabel(resolveSiteVersion(config, empty, {})), 'v1.0.1-local（本地）')
  for (const env of [{ VERCEL: '1' }, { VERCEL_DEPLOYMENT_ID: 'dpl_x' }, { VERCEL_GIT_COMMIT_SHA: commit },
    hosted('development', 'dev')]) assert.throws(() => resolveSiteVersion(config, empty, env), /local label/)
})

test('no build takes a ledger record or credential, on any branch', () => {
  for (const extra of [{ PEAK_LEDGER_READ_TOKEN: 'mock' }, { PEAK_LEDGER_TOKEN: 'mock' }, { PEAK_VERCEL_TOKEN: 'mock' },
    { PEAK_RELEASE_RECORD: '' }]) {
    for (const env of [{}, hosted('preview', 'dev'), hosted('preview', 'feature'), hosted('production', 'main')]) {
      assert.throws(() => resolveSiteVersion(config, empty + first, { ...env, ...extra }), /no release records/)
    }
  }
})

test('hosted builds need a known environment, branch and full commit', () => {
  for (const env of [hosted('preview', ''), hosted('preview', 'release-ledger'), hosted('staging', 'dev'),
    { ...hosted('preview', 'dev'), VERCEL_GIT_COMMIT_SHA: 'abc' }]) {
    assert.throws(() => resolveSiteVersion(config, empty, env))
  }
})

test('previews show the version their pending entries would release, never a release', () => {
  assert.deepEqual(resolveSiteVersion(config, empty, hosted('preview', 'feature')),
    { version: '1.0.2-preview.gaaaaaaaaaaaa', channel: 'preview', commit })
  assert.equal(formatVersionLabel(resolveSiteVersion(config, pendingFix + first, hosted('preview', 'dev'))),
    'v1.0.3-dev.gaaaaaaaaaaaa（测试）')
  assert.equal(resolveSiteVersion(config, empty + first, hosted('preview', 'dev')).version, '1.0.2-dev.gaaaaaaaaaaaa')
  assert.equal(resolveSiteVersion({ ...config, initialVersion: null }, empty, hosted('preview', 'dev')).version,
    '1.0.1-dev.gaaaaaaaaaaaa')
})

test('every update of dev gets the next number, other previews keep the commit', () => {
  const count = (updates) => resolveSiteVersion(config, empty, hosted('preview', 'dev'), () => updates).version
  assert.equal(count(85), '1.0.2-dev.85')
  assert.equal(count(86), '1.0.2-dev.86')
  assert.equal(count(null), '1.0.2-dev.gaaaaaaaaaaaa')
  const never = () => assert.fail('Only dev is numbered')
  assert.equal(resolveSiteVersion(config, empty, hosted('preview', 'feature'), never).version, '1.0.2-preview.gaaaaaaaaaaaa')
  assert.equal(resolveSiteVersion(config, empty, {}, never).version, '1.0.1-local')
  assert.throws(() => resolveSiteVersion(config, empty + first, hosted('production', 'main'), never), /is blocked/)
})

test('the build completes a shallow clone, and the output check always gets the same number', () => {
  const env = hosted('preview', 'dev')
  // A clone like Vercel's: only the newest 10 commits until the rest is fetched.
  const makeGit = (isShallow, canFetch) => {
    const calls = []
    return { calls, git: (...args) => {
      calls.push(args.join(' '))
      if (args[0] === 'rev-parse') return `${isShallow}`
      if (args[0] === 'rev-list') return isShallow ? '10' : '85'
      if (!canFetch) throw new Error('offline')
      isShallow = false
      return ''
    } }
  }
  const online = makeGit(true, true)
  assert.equal(countUpdates(env, online.git), null)
  assert.equal(fetchUpdates(env, online.git), 85)
  assert.equal(countUpdates(env, online.git), 85)
  assert.deepEqual(online.calls.filter((call) => call.startsWith('fetch')),
    [`fetch --quiet --unshallow https://github.com/sample/app.git ${commit}`])

  const offline = makeGit(true, false)
  assert.equal(fetchUpdates(env, offline.git), null)
  assert.equal(countUpdates(env, offline.git), null)

  const complete = makeGit(false, false)
  assert.equal(fetchUpdates(env, complete.git), 85)
  assert.ok(!complete.calls.some((call) => call.startsWith('fetch')))
  assert.equal(fetchUpdates(env, () => { throw new Error('no git') }), null)
})

test('production checks its released version, then stays blocked until both release prerequisites are enforced', () => {
  const main = hosted('production', 'main')
  assert.throws(() => resolveSiteVersion(config, empty + first, main),
    /^Error: Production 1\.0\.2 is blocked until the Codex code review and the verification run of its exact commit are enforced$/)
  assert.throws(() => resolveSiteVersion(config, empty + released('1.1.0', 'Added', 'Three') + first, main),
    /Production 1\.1\.0 is blocked/)
  // Unreleased entries, no release, a number that does not follow, or another source never reach the block.
  for (const [markdown, env, message] of [
    [pendingFix + first, main, /empty Unreleased/],
    [empty, main, /does not follow/],
    [empty + released('1.0.4', 'Fixed', 'Two') + first, main, /does not follow/],
    [empty + released('2.0.0', 'Fixed', 'Two') + first, main, /does not follow/],
    [empty + '\n## 1.0.2 - 2026-12-20\n\n### Changed\n\n- **Internal:** One\n', main, /Internal-only/],
    [empty + first, hosted('production', 'dev'), /approved GitHub source/],
    [empty + first, { ...main, VERCEL_GIT_PROVIDER: 'gitlab' }, /approved GitHub source/],
    [empty + '\n## 1.0.2 - 2026-12-20\n\n### Changed\n\n- One\n', main, /Invalid changelog/],
  ]) assert.throws(() => resolveSiteVersion(config, markdown, env), message)
})
