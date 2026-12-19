import assert from 'node:assert/strict'
import test from 'node:test'
import { formatVersionLabel, parseVersion } from '../scripts/version.ts'
import { resolveBuildVersion } from '../scripts/build-version.mjs'
import { config, makeFixture, firstCommit, secondCommit, thirdCommit } from './helpers/release-fixture.mjs'

test('local example and unnumbered previews never claim a release or fetch a ledger', async () => {
  const local = { ...config, initialVersion: null }
  const offline = () => assert.fail('Unexpected network')
  assert.equal(formatVersionLabel(await resolveBuildVersion(local, {}, offline)), 'v1.0.1-local（本地）')
  const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/sample', VERCEL_GIT_COMMIT_SHA: firstCommit }
  const preview = await resolveBuildVersion(local, env, offline)
  assert.equal(formatVersionLabel(preview), 'v1.0.1-preview.gaaaaaaaaaaaa（预览）')
  assert.equal(preview.commit, firstCommit)
  assert.equal((await resolveBuildVersion(config, env, offline)).version, '2.4.8-preview.gaaaaaaaaaaaa')
  await assert.rejects(resolveBuildVersion(config, { ...env, PEAK_LEDGER_READ_TOKEN: 'mock-reader' }, offline))
  for (const hosted of [
    { ...env, VERCEL_GIT_COMMIT_REF: 'dev' },
    { ...env, VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' },
  ]) {
    assert.deepEqual(await resolveBuildVersion(local, hosted, offline), preview)
    await assert.rejects(resolveBuildVersion(local, { ...hosted, PEAK_LEDGER_READ_TOKEN: 'mock-reader' }, offline))
    await assert.rejects(resolveBuildVersion(config, hosted, offline), /approved GitHub source branch/)
  }
  for (const invalid of [null, '', '1.01.0', 'v1.2.3', '1.2.3-dev.1', '1.0.9007199254740992']) {
    assert.throws(() => parseVersion(invalid))
  }
})

test('the build requires an active Git reservation bound to its own source, repository, project and ID', async () => {
  const fixture = makeFixture()
  const input = fixture.source()
  const ticket = await fixture.coordinator.stage(input)
  const env = fixture.buildEnv(ticket.deploymentId)
  const version = await resolveBuildVersion(config, env, fixture.request)
  assert.equal(formatVersionLabel(version), 'v2.4.8')
  assert.equal(version.commit, firstCommit)
  assert.match(version.binding, /^[a-f0-9]{64}$/)
  assert.ok(!JSON.stringify(version).includes(ticket.deploymentId))
  const forged = JSON.stringify({ ...input, version: '2.4.8', ledgerRevision: firstCommit, initialVersion: '2.4.8' })
  for (const overrides of [
    { VERCEL_ENV: undefined }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'dev' },
    { VERCEL_GIT_COMMIT_REF: 'dev' }, { VERCEL_GIT_COMMIT_SHA: secondCommit }, { VERCEL_GIT_PROVIDER: 'other' },
    { PEAK_TEAM_ID: 'team_wrong' }, { VERCEL_PROJECT_ID: 'prj_wrong' }, { VERCEL_GIT_REPO_ID: '15' },
    { PEAK_RELEASE_POLICY_DIGEST: 'f'.repeat(64) },
    { VERCEL_DEPLOYMENT_ID: 'dpl_direct' }, { PEAK_LEDGER_READ_TOKEN: '' }, { PEAK_RELEASE_RECORD: forged },
    { PEAK_LEDGER_TOKEN: 'mock-writer' }, { VERCEL_GIT_COMMIT_REF: 'release-ledger' },
  ]) await assert.rejects(resolveBuildVersion(config, { ...env, ...overrides }, fixture.request))
  await assert.rejects(resolveBuildVersion({ ...config, initialVersion: null }, env, fixture.request))
  await assert.rejects(resolveBuildVersion({ ...config, initialVersion: '2.4.7' }, env, fixture.request))
  fixture.state.unavailable = true
  await assert.rejects(resolveBuildVersion(config, env, fixture.request), /Do not reset/)
  fixture.state.unavailable = false
  fixture.state.ledger.events[0].version = '2.4.99'
  await assert.rejects(resolveBuildVersion(config, env, fixture.request), /Inconsistent/)
})

test('a builder that starts before bind waits only for the same reservation and fails on timeout', async () => {
  const fixture = makeFixture()
  const ticket = await fixture.coordinator.stage(fixture.source())
  const env = fixture.buildEnv(ticket.deploymentId)
  const events = fixture.state.ledger.events
  const bind = events.pop()
  let waits = 0
  const version = await resolveBuildVersion(config, env, fixture.request, async () => {
    waits++
    events.push(bind)
  })
  assert.equal(waits, 1)
  assert.equal(version.version, ticket.version)
  events.pop()
  waits = 0
  await assert.rejects(resolveBuildVersion(config, env, fixture.request, async () => { waits++ }), /no active/)
  assert.equal(waits, 5)
  await assert.rejects(resolveBuildVersion(config, env, fixture.request, async () => {
    events.push({ ...bind, deploymentId: 'dpl_other' })
  }), /no active/)
})

test('concurrent same-source requests use CAS and create one deployment only', async () => {
  const fixture = makeFixture()
  const input = fixture.source()
  const commands = [input, input, { ...input, requestId: 'concurrent-1' }, { ...input, requestId: 'concurrent-2' }]
  const results = await Promise.allSettled(commands.map(command => fixture.coordinator.stage(command)))
  assert.ok(fixture.state.conflicts > 0)
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(fixture.state.creates, 1)
  assert.equal((await fixture.snapshot()).channels.production.releases.size, 1)
})

test('dev and production reserve independently under contention, including identical source SHAs', async () => {
  const fixture = makeFixture()
  const dev = fixture.source(firstCommit, 'dev')
  const prod = fixture.source()
  const tickets = await Promise.all([fixture.ready(dev), fixture.ready(prod)])
  assert.ok(fixture.state.conflicts > 0)
  assert.deepEqual(tickets.map(ticket => ticket.version), ['2.4.8-dev.1', '2.4.8'])
  await fixture.change(tickets[0], 'devSwitch')
  assert.equal(fixture.state.switches, 1)
  assert.equal((await fixture.snapshot()).channels.production.current, 'dpl_original')
  await assert.rejects(fixture.change({ ...tickets[0], channel: 'production' }, 'bad'))
  fixture.state.heads.dev = secondCommit
  assert.equal((await fixture.ready(fixture.source(secondCommit, 'dev'))).version, '2.4.9-dev.1')
})

test('failed builds cannot go live and retry uses a fresh ID with the same number. Canceled numbers stay consumed', async () => {
  const fixture = makeFixture()
  const input = fixture.source()
  const failed = await fixture.coordinator.stage(input)
  const previousEnv = fixture.buildEnv(failed.deploymentId)
  fixture.state.deployments.get(failed.deploymentId).readyState = 'ERROR'
  await assert.rejects(fixture.coordinator.checkBuild(input.requestId, 'production'), /Build failed/)
  await assert.rejects(fixture.change(input, 'invalid'))
  const retry = await fixture.ready()
  assert.equal(retry.version, failed.version)
  assert.notEqual(retry.deploymentId, failed.deploymentId)
  await assert.rejects(resolveBuildVersion(config, previousEnv, fixture.request))
  await fixture.change(retry, 'retry')
  fixture.state.heads.main = secondCommit
  const canceled = await fixture.coordinator.stage(fixture.source(secondCommit))
  fixture.state.deployments.get(canceled.deploymentId).readyState = 'CANCELED'
  await assert.rejects(fixture.coordinator.checkBuild(canceled.requestId, 'production'), /canceled/)
  fixture.state.heads.main = thirdCommit
  assert.equal((await fixture.ready(fixture.source(thirdCommit))).version, '2.4.10')
  assert.equal((await fixture.snapshot()).channels.production.current, retry.deploymentId)
})

test('lost Git or deployment create acknowledgements never issue a second create', async () => {
  for (const operation of ['reserve', 'create', 'bind']) {
    const fixture = makeFixture()
    fixture.state.loseReply = operation
    const input = fixture.source()
    await assert.rejects(fixture.coordinator.stage(input), /lost response/)
    await assert.rejects(fixture.coordinator.stage(input))
    await assert.rejects(fixture.coordinator.stage(fixture.source()))
    assert.equal(fixture.state.creates, operation === 'reserve' ? 0 : 1)
    assert.equal(fixture.state.switches, 0)
  }
})
