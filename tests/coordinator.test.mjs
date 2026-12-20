import assert from 'node:assert/strict'
import test from 'node:test'
import { runReleaseJob } from '../scripts/release-job.mjs'
import { makeFixture, config, secondCommit, thirdCommit } from './helpers/release-fixture.mjs'

test('trusted job entry ignores caller-reported status, rejects PR runners and wrong workflow identity', async () => {
  const fixture = makeFixture()
  const input = fixture.source()
  const env = {
    GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main', GITHUB_REF_PROTECTED: 'true',
    GITHUB_SHA: thirdCommit, GITHUB_WORKFLOW_SHA: thirdCommit,
    GITHUB_WORKFLOW_REF: 'sample/app/.github/workflows/peak-release.yml@refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'sample/app', GITHUB_REPOSITORY_ID: '12',
    GITHUB_RUN_ID: '998', PEAK_RELEASE_ENABLED: 'true', PEAK_RELEASE_SCOPE: JSON.stringify(fixture.scope),
    PEAK_LEDGER_TOKEN: 'mock-writer', PEAK_VERCEL_TOKEN: 'mock-provider',
    RELEASE_ACTION: 'stage', RELEASE_CHANNEL: input.channel, RELEASE_COMMIT: input.commit, VERIFY_RUN_ID: input.runId,
  }
  for (const override of [
    { GITHUB_EVENT_NAME: 'pull_request_target' }, { GITHUB_REF_PROTECTED: 'false' },
    { GITHUB_REPOSITORY_ID: '99' }, { GITHUB_WORKFLOW_REF: 'other' }, { PEAK_RELEASE_ENABLED: undefined },
    { GITHUB_WORKFLOW_SHA: secondCommit },
    { PEAK_RELEASE_SCOPE: JSON.stringify({ ...fixture.scope, gateDigest: '0'.repeat(64) }) },
    { RELEASE_ACTION: 'finish', RELEASE_REQUEST_ID: 'bogus', status: 'succeeded' },
    { GITHUB_EVENT_NAME: 'workflow_run', RELEASE_ACTION: 'promote' },
  ]) await assert.rejects(runReleaseJob(config, { ...env, ...override }, fixture.request))
  assert.equal(fixture.state.creates, 0)
  const ticket = await fixture.ready(input)
  assert.equal((await runReleaseJob(config, {
    ...env, RELEASE_ACTION: 'promote', RELEASE_REQUEST_ID: ticket.requestId,
  }, fixture.request)).status, 'confirmed')
})

test('bad project controls, repo, branch head or verification cannot reserve or deploy', async () => {
  for (const tamper of [
    state => { state.project.autoAssignCustomDomains = true },
    state => { state.project.rollingRelease = {} },
    state => { state.project.lastAliasRequest = { jobStatus: 'pending' } },
    state => { state.project.accountId = 'team_wrong' },
    state => { state.project.link.repoId = '13' },
    state => { state.heads.main = secondCommit },
    state => { state.runs.get('1').workflow_id = 346 },
    state => { state.runs.get('1').event = 'pull_request' },
    state => { state.runs.get('1').head_repository.id = 13 },
    state => { state.runs.get('1').head_branch = 'dev' },
    state => { state.runs.get('1').head_sha = secondCommit },
    state => { state.runs.get('1').conclusion = 'failure' },
    state => { state.aliases['two.invalid'] = 'dpl_unmanaged' },
  ]) {
    const fixture = makeFixture()
    const input = fixture.source()
    tamper(fixture.state)
    await assert.rejects(fixture.coordinator.stage(input))
    assert.equal(fixture.state.creates, 0)
    assert.equal(fixture.state.ledger.events.length, 0)
  }
})

test('READY alone, forged metadata, changed artifacts and target swaps never authorize promotion', async () => {
  for (const tamper of [
    deployment => { deployment.id = 'dpl_impostor' },
    deployment => { deployment.creator.uid = 'untrusted' },
    deployment => { deployment.projectId = 'prj_bad' },
    deployment => { deployment.projectSettings.buildCommand = 'vite build' },
    deployment => { deployment.ownerId = 'team_wrong' },
    deployment => { deployment.gitSource.sha = secondCommit },
    deployment => { deployment.gitSource.ref = 'dev' },
    deployment => { deployment.gitSource.repoId = 98 },
    deployment => { deployment.meta.peakVersion = '2.4.99' },
    deployment => { deployment.meta.peakLedger = thirdCommit },
    deployment => { deployment.meta.peakRequest = 'different' },
    deployment => { deployment.target = null },
    deployment => { deployment.aliasAssigned = true },
    deployment => { deployment.readySubstate = 'ROLLING' },
    deployment => { deployment.checksConclusion = 'skipped' },
    deployment => { deployment.url = 'untrusted.invalid' },
    (_, files) => { files['/version.json'] = '{}' },
    (_, files) => { files['/index.html'] = '<html></html>' },
    (_, files) => { files['/assets/index.js'] = 'const label = "v2.4.8-dev.1"' },
  ]) {
    const fixture = makeFixture()
    const input = fixture.source()
    const ticket = await fixture.coordinator.stage(input)
    await fixture.completeBuild(ticket.deploymentId)
    const deployment = fixture.state.deployments.get(ticket.deploymentId)
    tamper(deployment, fixture.state.files.get(deployment.url))
    await assert.rejects(fixture.coordinator.checkBuild(input.requestId, 'production'))
    await assert.rejects(fixture.change(input, 'forged'))
    assert.equal(fixture.state.switches, 0)
    assert.equal((await fixture.snapshot()).channels.production.active.status, 'building')
  }
})

test('a concurrent promotion has one winner, and the verified artifact can be rolled back only after serving', async () => {
  const fixture = makeFixture()
  const first = await fixture.ready()
  const results = await Promise.allSettled([fixture.change(first, 'first'), fixture.change(first, 'duplicate')])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(fixture.state.switches, 1)
  fixture.state.heads.main = secondCommit
  const second = await fixture.ready(fixture.source(secondCommit))
  await assert.rejects(fixture.change(second, 'premature', 'rollback'))
  await fixture.change(second, 'second')
  await assert.rejects(fixture.change(first, 'late'))
  const restored = await fixture.change(first, 'restore', 'rollback')
  assert.equal(restored.version, first.version)
  assert.equal((await fixture.snapshot()).channels.production.current, first.deploymentId)
  await assert.rejects(fixture.change(second, 'late-again'), /Stale/)
  fixture.state.heads.main = thirdCommit
  assert.equal((await fixture.ready(fixture.source(thirdCommit))).version, '2.4.10')
})

test('after an uncertain POST, only fresh consistent provider evidence can finish the exact claim', async () => {
  const fixture = makeFixture()
  const ticket = await fixture.ready()
  fixture.state.loseReply = 'switch'
  await assert.rejects(fixture.change(ticket, 'uncertain'), /lost response/)
  const reconcile = () => fixture.coordinator.reconcile('production', 'uncertain', ticket.requestId)
  await assert.rejects(fixture.change(ticket, 'uncertain'))
  await assert.rejects(fixture.coordinator.reconcile('production', 'other', ticket.requestId))
  await assert.rejects(fixture.coordinator.reconcile('production', 'uncertain', 'not-this-request'))
  const { project, aliases, deployments } = fixture.state
  const original = { ...project.lastAliasRequest }
  for (const change of [
    { requestedAt: 1 }, { type: 'rollback' }, { fromDeploymentId: 'dpl_wrong' },
    { toDeploymentId: 'dpl_wrong' }, { jobStatus: 'failed' }, { jobStatus: 'pending' },
  ]) {
    project.lastAliasRequest = { ...original, ...change }
    await assert.rejects(reconcile())
  }
  project.lastAliasRequest = original
  aliases['two.invalid'] = 'dpl_original'
  await assert.rejects(reconcile())
  aliases['two.invalid'] = ticket.deploymentId
  deployments.get(ticket.deploymentId).readySubstate = 'STAGED'
  await assert.rejects(reconcile())
  deployments.get(ticket.deploymentId).readySubstate = 'PROMOTED'
  assert.equal((await fixture.snapshot()).channels.production.current, 'dpl_original')
  assert.equal((await reconcile()).status, 'confirmed')
  assert.equal(fixture.state.switches, 1)
  await assert.rejects(reconcile())
})

test('artifact mutation, branch drift or failed verification after claiming block external dispatch', async () => {
  for (const drift of ['artifact', 'head', 'verification', 'traffic']) {
    const fixture = makeFixture()
    const ticket = await fixture.ready()
    const state = fixture.state
    state.hook = () => {
      if (state.ledger.events.at(-1).type !== 'begin') return
      if (drift === 'head') state.heads.main = secondCommit
      if (drift === 'verification') state.runs.get(ticket.runId).conclusion = 'failure'
      if (drift === 'traffic') state.aliases['one.invalid'] = 'dpl_wrong'
      if (drift === 'artifact') state.files.get(state.deployments.get(ticket.deploymentId).url)['/assets/index.js'] += ' '
    }
    await assert.rejects(fixture.change(ticket, 'drift'))
    assert.equal(state.switches, 0)
    assert.ok((await fixture.snapshot()).channels.production.pending)
  }
})

test('lost dispatch acknowledgement or stale source after a switch keeps the channel locked', async () => {
  for (const mode of ['dispatch', 'after']) {
    const fixture = makeFixture()
    const ticket = await fixture.ready()
    if (mode === 'dispatch') fixture.state.loseReply = 'dispatch'
    else fixture.state.hook = () => {
      if (fixture.state.switches) fixture.state.heads.main = secondCommit
    }
    await assert.rejects(fixture.change(ticket, 'race'))
    await assert.rejects(fixture.coordinator.reconcile('production', 'race', ticket.requestId))
    assert.equal(fixture.state.switches, mode === 'dispatch' ? 0 : 1)
    assert.ok((await fixture.snapshot()).channels.production.pending)
    await assert.rejects(fixture.coordinator.stage(fixture.source(secondCommit)))
  }
})

test('a matching dev alias alone cannot reconcile a lost provider acknowledgement', async () => {
  const fixture = makeFixture()
  const dev = await fixture.ready(fixture.source(undefined, 'dev'))
  fixture.state.loseReply = 'switch'
  await assert.rejects(fixture.change(dev, 'preview'), /lost response/)
  await assert.rejects(fixture.coordinator.reconcile('dev', 'preview', dev.requestId), /Unconfirmed preview/)
  assert.equal((await fixture.snapshot()).channels.dev.current, 'dpl_test')
  assert.equal(fixture.state.switches, 1)
})
