import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { config, firstCommit, secondCommit, thirdCommit, makeFixture } from './helpers/release-fixture.mjs'
import { makeCoordinator } from '../scripts/coordinator.mjs'
import { getGateDigest, getLedgerScope, makeGitLedger } from '../scripts/git-ledger.mjs'
import { applyReviewedMigration, planMigration } from '../scripts/release-migration.mjs'
import { gitBlobSha, ledgerBytes, readSnapshot } from '../scripts/release.mjs'

async function interruptCreate() {
  const fixture = makeFixture()
  const input = fixture.source()
  fixture.state.loseReply = 'create'
  await assert.rejects(fixture.coordinator.stage(input), /lost response/)
  const [deployment] = fixture.state.deployments.values()
  const recover = () => fixture.coordinator.recoverBinding(input.channel, input.requestId)
  return { ...fixture, input, deployment, recover }
}

test('unbound deployment recovery uses two complete matching listings and never repeats create', async () => {
  const fixture = await interruptCreate()
  const { state, input, deployment } = fixture
  let pages = 0
  state.listing = (url, deployments) => {
    pages++
    return url.searchParams.has('until')
      ? { deployments, pagination: { count: 1, next: null } }
      : { deployments: [{ uid: 'dpl_old', meta: {} }], pagination: { count: 1, next: 11 } }
  }
  const recovered = await fixture.recover()
  assert.equal(recovered.deploymentId, deployment.id)
  assert.equal(pages, 4)
  await assert.rejects(fixture.recover())
  await fixture.completeBuild(deployment.id)
  await fixture.coordinator.checkBuild(input.requestId, input.channel)
  assert.equal((await fixture.change(input, 'after-recovery')).status, 'confirmed')
  assert.equal(state.creates, 1)
})

test('before-bind failure is recorded only against the verified ID. A new attempt reuses the number', async () => {
  const fixture = await interruptCreate()
  fixture.deployment.readyState = 'ERROR'
  const { version } = await fixture.recover()
  await assert.rejects(fixture.coordinator.checkBuild(fixture.input.requestId, 'production'), /Build failed/)
  assert.equal((await fixture.ready()).version, version)
  assert.equal(fixture.state.creates, 2)
})

test('zero, ambiguous, stale, forged, incomplete or changing deployment evidence cannot bind', async () => {
  for (const change of [
    ({ state }) => state.deployments.clear(),
    ({ state, deployment }) => state.deployments.set('dpl_extra', { ...deployment, id: 'dpl_extra' }),
    ({ state }) => { state.listing = (_, deployments) => ({ deployments, pagination: { count: 2, next: null } }) },
    ({ state }) => { state.listing = (_, deployments) => ({ deployments, pagination: { count: 1, next: 42 } }) },
    ({ state }) => { state.listing = (_, deployments) => ({
      deployments: [...deployments, { uid: 'dpl_unknown' }], pagination: { count: 2, next: null },
    }) },
    ({ state }) => {
      let reads = 0
      state.listing = (_, deployments) => ++reads === 1
        ? { deployments, pagination: { count: 1, next: null } }
        : { deployments: [], pagination: { count: 0, next: null } }
    },
    ({ deployment }) => { deployment.meta.peakIntent = firstCommit },
    ({ deployment }) => { deployment.creator.uid = 'other' },
    ({ deployment }) => { deployment.createdAt = 1 },
    ({ deployment }) => { deployment.readyState = 'READY' },
    ({ deployment }) => { deployment.gitSource.sha = secondCommit },
    ({ state }) => { state.aliases['one.invalid'] = 'dpl_conflict' },
  ]) {
    const fixture = await interruptCreate()
    change(fixture)
    await assert.rejects(fixture.recover())
    assert.equal((await fixture.snapshot()).channels.production.active.status, 'reserved')
    assert.equal(fixture.state.creates, 1)
  }
})

test('unacknowledged reservation, write conflict and two recovery workers cannot duplicate binding', async () => {
  const absent = makeFixture()
  const input = absent.source()
  absent.state.loseReply = 'reserve'
  await assert.rejects(absent.coordinator.stage(input))
  await assert.rejects(absent.coordinator.recoverBinding(input.channel, input.requestId))
  assert.equal(absent.state.creates, 0)
  const fixture = await interruptCreate()
  const results = await Promise.allSettled([fixture.recover(), fixture.recover()])
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1)
  assert.equal(fixture.state.ledger.events.filter(event => event.type === 'bind').length, 1)
  assert.equal(fixture.state.creates, 1)
})

test('a later descendant is observed only after a confirmed switch, never used as promotion evidence', async () => {
  const fixture = makeFixture()
  const ticket = await fixture.ready()
  fixture.state.hook = () => {
    if (fixture.state.switches) fixture.state.heads.main = secondCommit
  }
  const comparison = { status: 'ahead', ahead_by: 1, behind_by: 0,
    base_commit: { sha: firstCommit }, merge_base_commit: { sha: firstCommit } }
  fixture.state.comparisons.set(firstCommit + '...' + secondCommit, comparison)
  const result = await fixture.change(ticket, 'moved')
  fixture.state.hook = null
  assert.equal(result.superseded, true)
  const state = (await fixture.snapshot()).channels.production
  assert.equal(state.current, ticket.deploymentId)
  assert.equal(state.latest, null)
  assert.equal(state.pending, null)
  assert.equal(fixture.state.ledger.events.at(-1).observedHead, secondCommit)
  await assert.rejects(fixture.change(ticket, 'late'), /Stale/)
  const next = await fixture.ready(fixture.source(secondCommit))
  assert.notEqual(next.version, ticket.version)
})

test('a provably unsent reservation or switch can be canceled. Dispatch markers keep the lock', async () => {
  const fixture = makeFixture()
  const input = fixture.source()
  fixture.state.loseReply = 'reserve'
  await assert.rejects(fixture.coordinator.stage(input))
  await fixture.coordinator.cancelUnsent(input.channel, input.requestId)
  const retry = await fixture.ready()
  assert.equal(retry.version, '2.4.8')
  fixture.state.loseReply = 'begin'
  await assert.rejects(fixture.change(retry, 'unstarted'))
  await fixture.coordinator.cancelUnsent(input.channel, retry.requestId, 'unstarted')
  await assert.rejects(fixture.change(retry, 'unstarted'))
  fixture.state.loseReply = 'dispatch'
  await assert.rejects(fixture.change(retry, 'uncertain'))
  await assert.rejects(fixture.coordinator.cancelUnsent(input.channel, retry.requestId, 'uncertain'))
  assert.equal(fixture.state.switches, 0)
  const unbound = await interruptCreate()
  await assert.rejects(unbound.coordinator.cancelUnsent('production', unbound.input.requestId))
  assert.equal(unbound.state.creates, 1)
})

test('a dropped channel lock cannot race the original worker into a late create', async () => {
  const fixture = makeFixture()
  const input = fixture.source()
  const store = fixture.store
  const write = store.compareAndSwap
  store.compareAndSwap = async (revision, ledger) => {
    if (ledger.events.at(-1).type === 'create-intent') {
      await fixture.coordinator.cancelUnsent('production', input.requestId)
    }
    return write(revision, ledger)
  }
  await assert.rejects(fixture.coordinator.stage(input))
  assert.equal(fixture.state.creates, 0)
  assert.equal((await fixture.snapshot()).channels.production.active, null)
})

test('force-push, unstable ancestry or revised PR evidence after dispatch keep the lock', async () => {
  for (const mode of ['diverged', 'moved', 'pr']) {
    const fixture = makeFixture()
    const ticket = await fixture.ready()
    fixture.state.loseReply = 'switch'
    await assert.rejects(fixture.change(ticket, 'switch'))
    fixture.state.heads.main = secondCommit
    fixture.state.comparisons.set(firstCommit + '...' + secondCommit, {
      status: mode === 'diverged' ? 'diverged' : 'ahead', ahead_by: 1, behind_by: 0,
      base_commit: { sha: firstCommit }, merge_base_commit: { sha: firstCommit },
    })
    if (mode === 'moved') fixture.state.hook = url => {
      if (url.pathname.includes('/compare/')) fixture.state.heads.main = thirdCommit
    }
    if (mode === 'pr') {
      const path = Object.keys(fixture.state.evidence).find(key => key.includes('/statuses?'))
      fixture.state.evidence[path][0].id++
    }
    await assert.rejects(fixture.coordinator.reconcile('production', 'switch', ticket.requestId))
    assert.ok((await fixture.snapshot()).channels.production.pending)
    assert.equal(fixture.state.switches, 1)
  }
})

async function failedSwitch(loseResponse = false) {
  const fixture = makeFixture()
  const ticket = await fixture.ready()
  fixture.state.failTraffic = true
  if (loseResponse) fixture.state.loseReply = 'switch'
  await assert.rejects(fixture.change(ticket, 'failed'))
  const confirm = () => fixture.coordinator.resolveFailure('production', 'failed', ticket.requestId)
  return { ...fixture, ticket, confirm }
}

test('a confirmed failed job clears the exact lock and requires a new operation ID', async () => {
  const fixture = await failedSwitch()
  const result = await fixture.confirm()
  assert.equal(result.status, 'confirmed-failure')
  const state = (await fixture.snapshot()).channels.production
  assert.equal(state.current, 'dpl_original')
  assert.equal(state.pending, null)
  await assert.rejects(fixture.confirm())
  await assert.rejects(fixture.change(fixture.ticket, 'failed'))
  assert.equal(fixture.state.switches, 1)
  fixture.state.failTraffic = false
  await delay(2)
  assert.equal((await fixture.change(fixture.ticket, 'fresh')).status, 'confirmed')
  assert.equal(fixture.state.switches, 2)
})

test('failure reconciliation rejects missing ack, stale or changed jobs, partial traffic and alias drift', async () => {
  const noAck = await failedSwitch(true)
  await assert.rejects(noAck.confirm())
  for (const change of [
    state => { state.project.lastAliasRequest = null },
    state => { state.project.lastAliasRequest.jobStatus = 'in-progress' },
    state => { state.project.lastAliasRequest.requestedAt = 1 },
    state => { state.project.lastAliasRequest.type = 'rollback' },
    state => { state.project.lastAliasRequest.toDeploymentId = 'dpl_wrong' },
    state => { state.project.targets.production.id = 'dpl_wrong' },
    state => { state.aliases['two.invalid'] = 'dpl_wrong' },
    state => { state.deployments.values().next().value.readySubstate = 'PROMOTED' },
    state => {
      let reads = 0
      state.hook = url => {
        if (url.pathname.startsWith('/v9/') && ++reads === 3) state.project.lastAliasRequest.requestedAt++
      }
    },
  ]) {
    const fixture = await failedSwitch()
    change(fixture.state)
    await assert.rejects(fixture.confirm())
    assert.ok((await fixture.snapshot()).channels.production.pending)
    assert.equal(fixture.state.switches, 1)
  }
})

test('queue audit detects a replaced push, ignores stale candidates and never stages on its own', async () => {
  const fixture = makeFixture()
  const old = fixture.source()
  const fresh = fixture.source(secondCommit)
  fixture.state.heads.main = secondCommit
  await assert.rejects(fixture.coordinator.auditQueue(old))
  assert.equal((await fixture.coordinator.auditQueue(fresh)).status, 'missing')
  assert.equal(fixture.state.ledger.events.length, 0)
  await fixture.coordinator.stage(fresh)
  assert.equal((await fixture.coordinator.auditQueue(fresh)).status, 'blocked')
  assert.equal(fixture.state.creates, 1)
})

async function migrationInputs() {
  const fixture = makeFixture()
  const ticket = await fixture.ready()
  await fixture.change(ticket, 'first')
  fixture.state.heads.main = secondCommit
  const source = fixture.source(secondCommit)
  fixture.state.tree.push({ path: 'scripts/changed.mjs', type: 'blob', mode: '100644', sha: secondCommit })
  const proposedScope = { ...fixture.scope, gateDigest: getGateDigest(fixture.state.tree) }
  const proposed = makeGitLedger(proposedScope, config.initialVersion, 'mock-writer', fixture.request)
  const approval = { previousPolicy: getLedgerScope(fixture.scope).policyDigest,
    nextPolicy: proposed.scope.policyDigest, reviewedCommit: secondCommit, runId: source.runId,
    previousBlobSha: (await fixture.snapshot()).revision }
  return { fixture, ticket, inputs: { current: fixture.store, proposed, currentScope: fixture.scope,
    proposedScope, provider: fixture.provider, approval } }
}

test('approved migration preserves the ledger prefix, rollback identity and sequence and fences old writers', async () => {
  const { fixture, inputs, ticket } = await migrationInputs()
  const before = await fixture.snapshot()
  const plan = await planMigration(inputs)
  assert.equal(fixture.state.ledger.events.length, before.ledger.events.length)
  await assert.rejects(applyReviewedMigration(inputs, '0'.repeat(40)))
  const revision = await applyReviewedMigration(inputs, plan.nextBlobSha)
  assert.equal(revision, plan.nextBlobSha)
  await assert.rejects(fixture.snapshot(), /policy/)
  const after = await readSnapshot(inputs.proposed)
  assert.deepEqual(after.ledger.events.slice(0, -1), before.ledger.events)
  assert.equal(after.channels.production.current, ticket.deploymentId)
  assert.ok(after.channels.production.promoted.has(ticket.deploymentId))
  assert.equal(after.getTicket(ticket.requestId).ledgerBlobSha, before.getTicket(ticket.requestId).ledgerBlobSha)
  assert.equal(after.channels.production.latest, null)
  assert.deepEqual([...after.channels.production.releases], [...before.channels.production.releases])
  assert.equal(gitBlobSha(ledgerBytes(after.ledger)), revision)
  const next = makeCoordinator(inputs.proposed, fixture.provider, fixture.request)
  const reserved = await next.stage({ channel: 'production', commit: secondCommit,
    requestId: 'after-migration', runId: inputs.approval.runId })
  assert.equal(reserved.version, '2.4.9')
})

test('a migration losing the CAS or its acknowledgement never retries a policy write', async () => {
  for (const mode of ['conflict', 'lost']) {
    const { inputs, fixture } = await migrationInputs()
    const plan = await planMigration(inputs)
    const write = inputs.current.compareAndSwap
    let calls = 0
    inputs.current.compareAndSwap = async (...args) => {
      calls++
      if (mode === 'conflict') return null
      fixture.state.loseReply = 'migrate-policy'
      return write(...args)
    }
    await assert.rejects(applyReviewedMigration(inputs, plan.nextBlobSha))
    assert.equal(calls, 1)
    const active = await readSnapshot(mode === 'conflict' ? inputs.current : inputs.proposed)
    assert.equal(active.revision, mode === 'conflict' ? plan.previousBlobSha : plan.nextBlobSha)
  }
})

test('protected or redirected artifacts cannot authorize recovery or receive provider credentials', async () => {
  for (const status of [302, 401, 403]) {
    const fixture = makeFixture()
    const ticket = await fixture.ready()
    const coordinator = makeCoordinator(fixture.store, fixture.provider, async (url, options) => {
      assert.equal(options.redirect, 'error')
      assert.equal(options.credentials, 'omit')
      assert.equal(options.headers, undefined)
      assert.equal(new URL(url).pathname, '/version.json')
      return new Response(null, { status })
    })
    await assert.rejects(coordinator.changeTraffic({ ...ticket, action: 'promote', operationId: 'blocked' }),
      /artifact unavailable/)
    assert.equal(fixture.state.switches, 0)
    assert.equal((await fixture.snapshot()).channels.production.pending, null)
  }
})

test('migration blocks live claims, changed identities, reused policies, wrong output and stale plans', async () => {
  for (const mode of ['identity', 'alias', 'revision', 'same', 'tamper', 'pending']) {
    const { fixture, inputs, ticket } = await migrationInputs()
    const snapshot = await fixture.snapshot()
    if (mode === 'identity') inputs.proposedScope.creatorId = 'other'
    if (mode === 'alias') fixture.state.aliases['two.invalid'] = 'dpl_other'
    if (mode === 'revision') inputs.approval.previousBlobSha = firstCommit
    if (mode === 'same') {
      inputs.proposed = inputs.current
      inputs.proposedScope = inputs.currentScope
      inputs.approval.nextPolicy = inputs.approval.previousPolicy
    }
    if (mode === 'tamper') fixture.state.ledger.events[0].version = '99.0.1'
    if (mode === 'pending') {
      const pending = { type: 'reserve', channel: 'dev', requestId: ticket.requestId + '-dev',
        runId: '753', commit: firstCommit, evidenceDigest: 'e'.repeat(64), version: '2.4.9-dev.1',
        impact: 'patch', baseCommit: firstCommit, replaces: null }
      fixture.state.ledger.events.push(pending)
      inputs.approval.previousBlobSha = (await fixture.snapshot()).revision
    }
    await assert.rejects(planMigration(inputs))
    assert.equal(fixture.state.ledger.events.length, snapshot.ledger.events.length + Number(mode === 'pending'))
  }
})
