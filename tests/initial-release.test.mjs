import assert from 'node:assert/strict'
import test from 'node:test'
import { checkChangelog } from '../scripts/changelog.mjs'
import { resolveBuildVersion } from '../scripts/build-version.mjs'
import { readVersionConfig } from '../scripts/version.ts'
import { config, firstCommit, makeChangelog, makeFixture, secondCommit, thirdCommit } from './helpers/release-fixture.mjs'

// The shared fixture uses a sample series. These checks run on the series the repository really ships.
Object.assign(config, readVersionConfig())
const released = ['Fixed', 'Sample a']

function commit({ state, source }, sha, entries, { channel = 'production', sameAs } = {}) {
  state.changelogs.set(sha, makeChangelog(...entries))
  if (sameAs) state.published.set(sha, sameAs)
  state.heads[channel === 'production' ? 'main' : 'dev'] = sha
  return source(sha, channel)
}

async function live() {
  const fixture = makeFixture()
  const first = await fixture.ready()
  await fixture.change(first, 'first')
  return { fixture, first }
}

async function failBuild(fixture, input) {
  const { deploymentId, version } = await fixture.coordinator.stage(input)
  fixture.state.deployments.get(deploymentId).readyState = 'ERROR'
  await assert.rejects(fixture.coordinator.checkBuild(input.requestId, input.channel), /Build failed/)
  return version
}

test('the first production release is exactly 1.0.2, whatever the changelog declares', async () => {
  assert.equal(config.initialVersion, '1.0.2')
  const fixture = makeFixture()
  const entries = [released, ['Removed', 'Old'], ['Changed', '**Breaking:** New']]
  const dev = await fixture.ready(commit(fixture, firstCommit, entries, { channel: 'dev' }))
  assert.equal(dev.version, '1.0.2-dev.1')
  const first = await fixture.ready(commit(fixture, firstCommit, entries))
  assert.equal(first.version, '1.0.2')
  assert.equal((await fixture.change(first, 'first')).version, '1.0.2')
})

test('later releases continue the series by impact', async () => {
  for (const [group, version] of [['Fixed', '1.0.3'], ['Added', '1.1.0'], ['Removed', '2.0.0']]) {
    const { fixture } = await live()
    assert.equal((await fixture.ready(commit(fixture, secondCommit, [released, [group, 'New']]))).version, version)
  }
})

test('without a usable ledger only dev and main builds fail', async () => {
  const fixture = makeFixture()
  const env = fixture.buildEnv((await fixture.coordinator.stage(fixture.source())).deploymentId)
  const offline = () => assert.fail('Unexpected network')
  fixture.state.unavailable = true
  await assert.rejects(resolveBuildVersion(config, env, fixture.request), /Do not reset/)
  fixture.state.unavailable = false
  // A ledger seeded for another series must not supply a number.
  await assert.rejects(resolveBuildVersion({ ...config, initialVersion: '1.0.3' }, env, fixture.request), /version series/)
  // What the platform sends today: the source identity, without any release setting.
  for (const [environment, ref] of [['preview', 'dev'], ['production', 'main']]) {
    await assert.rejects(resolveBuildVersion(config, {
      VERCEL: '1', VERCEL_ENV: environment, VERCEL_GIT_COMMIT_REF: ref, VERCEL_GIT_COMMIT_SHA: firstCommit,
      VERCEL_GIT_PROVIDER: 'github', VERCEL_GIT_REPO_OWNER: 'sample', VERCEL_GIT_REPO_SLUG: 'app',
      VERCEL_GIT_REPO_ID: '12', VERCEL_PROJECT_ID: 'prj_mock', VERCEL_DEPLOYMENT_ID: 'dpl_automatic',
    }, offline), /Invalid release scope/)
  }
  assert.equal((await resolveBuildVersion(config, {}, offline)).channel, 'local')
  assert.equal((await resolveBuildVersion(config, {
    VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/sample', VERCEL_GIT_COMMIT_SHA: firstCommit,
  }, offline)).version, '1.0.2-preview.gaaaaaaaaaaaa')
})

test('concurrent first requests use one number and one deployment', async () => {
  const fixture = makeFixture()
  const input = fixture.source()
  const requests = [input, input, { ...input, requestId: 'other-1' }, { ...input, requestId: 'other-2' }]
  const results = await Promise.allSettled(requests.map(item => fixture.coordinator.stage(item)))
  assert.deepEqual(results.filter(item => item.status === 'fulfilled').map(item => item.value.version), ['1.0.2'])
  assert.ok(fixture.state.conflicts > 0)
  assert.equal(fixture.state.creates, 1)
  await assert.rejects(fixture.coordinator.stage(input), /Already reserved/)
  // A newer main commit must wait for the first candidate instead of taking a second number.
  const newer = commit(fixture, secondCommit, [released, ['Fixed', 'New']])
  await assert.rejects(fixture.coordinator.stage(newer), /Resolve the outstanding request first/)
  assert.equal(fixture.state.creates, 1)
})

test('a failed first candidate keeps 1.0.2 for a retry or a docs-only commit, but not for a fix', async () => {
  for (const [sha, options, version] of [
    [firstCommit, {}, '1.0.2'], [secondCommit, { sameAs: firstCommit }, '1.0.2'], [secondCommit, {}, '1.0.3'],
  ]) {
    const fixture = makeFixture()
    assert.equal(await failBuild(fixture, fixture.source()), '1.0.2')
    const next = await fixture.ready(commit(fixture, sha, [released, ['Fixed', 'New']], options))
    assert.equal(next.version, version)
    assert.equal((await fixture.change(next, 'first')).version, version)
  }
})

test('the first release cannot roll back to the baseline, and a manual restore locks production', async () => {
  const { fixture, first } = await live()
  const { state } = fixture
  function serve(id) {
    state.project.targets.production.id = id
    for (const alias of fixture.scope.productionAliases) state.aliases[alias] = id
  }
  await assert.rejects(fixture.change(first, 'self', 'rollback'), /already active/)
  await assert.rejects(fixture.change({ ...first, requestId: 'dpl_original' }, 'baseline', 'rollback'), /Unknown reservation/)
  const events = state.ledger.events.length
  serve('dpl_original')
  const input = commit(fixture, secondCommit, [released, ['Fixed', 'New']])
  await assert.rejects(fixture.coordinator.stage(input), /Traffic disagrees/)
  await assert.rejects(fixture.change(first, 'again', 'rollback'), /Traffic disagrees/)
  assert.equal(state.ledger.events.length, events)
  assert.equal(state.creates, 1)
  serve(first.deploymentId)
  const second = await fixture.ready(input)
  assert.equal(second.version, '1.0.3')
  await fixture.change(second, 'second')
  assert.equal((await fixture.change(first, 'restore', 'rollback')).version, '1.0.2')
  await assert.rejects(fixture.change(second, 'replay'), /Stale release/)
  const third = await fixture.ready(commit(fixture, thirdCommit, [released, ['Fixed', 'New'], ['Fixed', 'Next']]))
  assert.equal(third.version, '1.0.4')
})

test('the changelog accepts 1.0.2 as its first release and nothing older', () => {
  const section = version => makeChangelog(released).replace('Unreleased\n', `Unreleased\n\n## ${version} - 2026-12-20\n`)
  assert.deepEqual(checkChangelog(section('1.0.2'), config.initialVersion), [])
  assert.match(checkChangelog(section('1.0.1'), config.initialVersion).join(), /older than initialVersion/)
})
