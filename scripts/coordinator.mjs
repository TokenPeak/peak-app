import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { makeArtifactVersion } from './build-version.mjs'
import { appendEvent, readSnapshot, requireDeploymentId, requireId } from './release.mjs'
import { formatVersionLabel, requireCommit } from './version.ts'

// Read only the immutable deployment host returned by the authenticated API.
// Never forward GitHub or Vercel API credentials to the deployed application.
async function verifyArtifact(ticket, deployment, request) {
  if (deployment.readyState !== 'READY' || !/^[a-z0-9-]+\.vercel\.app$/.test(deployment.url)) {
    throw new Error('Missing immutable, ready deployment')
  }
  async function download(path, contentType) {
    const response = await request('https://' + deployment.url + path, {
      redirect: 'error', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000),
    })
    if (response.status !== 200 || !contentType.test(response.headers.get('content-type') ?? '')) {
      throw new Error('Deployment artifact unavailable or unexpected content type')
    }
    return response.text()
  }
  const expected = makeArtifactVersion(ticket)
  const manifest = await download('/version.json', /^application\/json\b/i)
  if (!isDeepStrictEqual(JSON.parse(manifest), expected)) throw new Error('Deployment version mismatch')
  const html = await download('/index.html', /^text\/html\b/i)
  const entries = [...html.matchAll(/<script\b[^>]*type="module"[^>]*src="(\/assets\/[\w.-]+\.js)"/g)]
  if (!html.includes(`name="peak-release" content="${expected.binding}"`) || entries.length !== 1) {
    throw new Error('Unexpected HTML release binding or entry point')
  }
  const script = await download(entries[0][1], /^(?:application|text)\/javascript\b/i)
  const label = formatVersionLabel(expected)
  if (!['"', "'", '`'].some(quote => script.includes(quote + label + quote))) {
    throw new Error('Unexpected embedded profile version')
  }
  const digest = createHash('sha256').update(JSON.stringify([manifest, html, script])).digest('hex')
  if (ticket.digest && digest !== ticket.digest) throw new Error('Artifact changed since verification')
  return digest
}

export function makeCoordinator(store, provider, request = fetch) {
  async function requireCurrent(snapshot, channel) {
    const current = snapshot.channels[channel].current
    if (await provider.traffic(channel, snapshot.channels.production.lastFailure) !== current) {
      throw new Error('Traffic disagrees with the release ledger')
    }
    return current
  }

  // Decide whether a commit needs a number, from the live release and the last candidate.
  async function planRelease(snapshot, channel, commit) {
    const baseCommit = snapshot.getLiveCommit()
    const impact = await store.classify(baseCommit, commit)
    const { last, promoted } = snapshot.channels[channel]
    const isSame = last !== null && !await store.hasPublishedChange(last.commit, commit)
    if (impact === 'none' || (isSame && promoted.has(last.deploymentId))) {
      return { impact: 'none', baseCommit, replaces: null }
    }
    const canReplace = isSame && last.commit !== commit && (channel === 'production' || last.baseCommit === baseCommit)
    return { impact, baseCommit, replaces: canReplace ? last.requestId : null }
  }

  // An operator can inspect a dropped or replaced queue entry. This never
  // creates a reservation, synthesizes a CI run or replays a provider POST.
  async function auditQueue({ channel, commit, runId }) {
    const before = await readSnapshot(store)
    await requireCurrent(before, channel)
    const { evidenceDigest } = await store.verifySource({ channel, commit, runId })
    const state = before.channels[channel]
    const matched = [...before.attempts.values()].filter(item => item.channel === channel && item.commit === commit).at(-1)
    const plan = matched ? null : await planRelease(before, channel, commit)
    if ((await readSnapshot(store)).revision !== before.revision) throw new Error('Queue changed during audit')
    if (state.pending) return { status: 'blocked', operationId: state.pending.operationId }
    if (state.active) return { status: 'blocked', requestId: state.active.requestId }
    if (plan?.impact === 'none') return { status: 'skipped', channel, commit, runId }
    if (!matched) return { status: 'missing', channel, commit, runId, evidenceDigest }
    if (matched.evidenceDigest !== evidenceDigest) throw new Error('Queued evidence differs from the recorded request')
    return { status: matched.status, requestId: matched.requestId, isLatest: state.latest === matched }
  }

  async function stage({ channel, commit, requestId, runId }) {
    requireCommit(commit)
    requireId(requestId, 'request ID')
    const before = await readSnapshot(store)
    await requireCurrent(before, channel)
    const { evidenceDigest } = await store.verifySource({ channel, commit, runId })
    if (before.attempts.has(requestId)) {
      throw new Error('Already reserved. Inspect the original request. Never repeat deployment creation.')
    }
    const plan = await planRelease(before, channel, commit)
    if (plan.impact === 'none') {
      if ((await readSnapshot(store)).revision !== before.revision) throw new Error('Ledger changed during classification')
      return { status: 'skipped', requestId, commit }
    }
    const reservation = { type: 'reserve', channel, commit, requestId, runId, evidenceDigest, ...plan }
    const applied = await appendEvent(store, reservation)
    const snapshot = await readSnapshot(store)
    const ticket = snapshot.getTicket(requestId)
    if (!applied || ticket.status !== 'reserved') {
      throw new Error('Already reserved. Inspect the original request. Never repeat deployment creation.')
    }
    await requireCurrent(snapshot, channel)
    await store.verifySource(ticket)
    await appendEvent(store, { type: 'create-intent', requestId, channel, startedAt: Date.now() })
    const intent = await readSnapshot(store)
    const creating = intent.getTicket(requestId)
    await requireCurrent(intent, channel)
    await store.verifySource(creating)
    const deploymentId = await provider.create(creating, intent.channels.production.lastFailure)
    requireDeploymentId(deploymentId)
    const observed = await provider.inspect({ ...creating, deploymentId })
    if (observed.aliasAssigned || observed.readyState === 'READY') {
      throw new Error('Deployment bypassed its build binding')
    }
    await requireCurrent(snapshot, channel)
    await appendEvent(store, { type: 'bind', channel, requestId, deploymentId })
    return { requestId, deploymentId, version: ticket.version }
  }

  async function recoverBinding(channel, requestId) {
    const snapshot = await readSnapshot(store)
    const ticket = snapshot.getTicket(requestId)
    if (ticket.channel !== channel || ticket.status !== 'reserved' || !ticket.intentBlobSha ||
        snapshot.channels[channel].active?.requestId !== requestId) throw new Error('No unbound creation intent')
    await requireCurrent(snapshot, channel)
    const deploymentId = await provider.findCreated(ticket)
    const observed = await provider.inspect({ ...ticket, deploymentId })
    if (!['ERROR', 'CANCELED'].includes(observed.readyState)) await store.verifySource(ticket)
    if (deploymentId !== await provider.findCreated(ticket)) throw new Error('Deployment identity changed')
    await requireCurrent(snapshot, channel)
    await appendEvent(store, { type: 'bind', channel, requestId, deploymentId }, snapshot.revision)
    return { requestId, deploymentId, version: ticket.version }
  }

  async function cancelUnsent(channel, requestId, operationId = null) {
    const snapshot = await readSnapshot(store)
    const ticket = snapshot.getTicket(requestId)
    if (ticket.channel !== channel) throw new Error('Wrong release channel')
    await requireCurrent(snapshot, channel)
    await appendEvent(store, { type: 'cancel-unsent', channel, requestId, operationId }, snapshot.revision)
    return { status: 'canceled-before-dispatch', requestId, operationId }
  }

  async function checkBuild(requestId, expectedChannel) {
    const snapshot = await readSnapshot(store)
    const ticket = snapshot.getTicket(requestId)
    const { channel, deploymentId } = ticket
    if (channel !== expectedChannel || ticket.status !== 'building') throw new Error('No active build for this request')
    const deployment = await provider.inspect(ticket)
    const status = { READY: 'ready', ERROR: 'failed', CANCELED: 'canceled' }[deployment.readyState]
    if (!status) return { status: 'building' }
    let digest = null
    if (status === 'ready') {
      if (channel === 'production' && (deployment.readySubstate !== 'STAGED' || deployment.aliasAssigned)) {
        throw new Error('Expected staged production before verification')
      }
      digest = await verifyArtifact(ticket, deployment, request)
    }
    await requireCurrent(snapshot, channel)
    await appendEvent(store, { type: 'build', channel, requestId, deploymentId, status, digest })
    if (status !== 'ready') throw new Error('Build ' + status)
    return { status, version: ticket.version, deploymentId }
  }

  async function verifyCandidate(ticket, action) {
    const deployment = await provider.inspect(ticket)
    if (action === 'promote' && ticket.channel === 'production' &&
        (deployment.readySubstate !== 'STAGED' || deployment.aliasAssigned)) {
      throw new Error('Expected staged production candidate')
    }
    await verifyArtifact(ticket, deployment, request)
    if (action === 'promote') await store.verifySource(ticket)
  }

  async function reconcile(channel, operationId, expectedRequestId) {
    const snapshot = await readSnapshot(store)
    const pending = snapshot.channels[channel].pending
    if (!pending?.dispatched || pending.operationId !== operationId || pending.requestId !== expectedRequestId) {
      throw new Error('No matching dispatched operation')
    }
    if (channel === 'dev' && !pending.acknowledged) throw new Error('Unconfirmed preview alias request')
    const { requestId, deploymentId, action, previous, claimedAt } = pending
    const ticket = snapshot.getTicket(requestId)
    await verifyCandidate(ticket, 'observe')
    const observedHead = action === 'promote'
      ? (await store.verifySource(ticket, { afterDispatch: true })).observedHead
      : null
    const observedDeploymentId = await provider.assertServed(action, ticket, previous, claimedAt,
      snapshot.channels.production.lastFailure)
    await appendEvent(store, {
      type: 'finish', channel, requestId, deploymentId, operationId, observedDeploymentId, observedHead,
    }, snapshot.revision)
    return { status: 'confirmed', channel, deploymentId, version: ticket.version,
      superseded: action === 'promote' && observedHead !== ticket.commit }
  }

  async function resolveFailure(channel, operationId, requestId) {
    const snapshot = await readSnapshot(store)
    const state = snapshot.channels[channel]
    const pending = state?.pending
    if (!pending || pending.operationId !== operationId || pending.requestId !== requestId) {
      throw new Error('No matching pending claim')
    }
    const ticket = snapshot.getTicket(requestId)
    await verifyCandidate(ticket, 'observe')
    const requestedAt = await provider.confirmFailedSwitch(ticket, pending, state.lastFailure)
    await appendEvent(store, {
      type: 'failed-switch', requestId, channel, operationId, deploymentId: ticket.deploymentId,
      requestedAt, observedDeploymentId: pending.previous,
    }, snapshot.revision)
    return { status: 'confirmed-failure', channel, unchanged: pending.previous }
  }

  async function changeTraffic({ channel, action, requestId, operationId }) {
    const snapshot = await readSnapshot(store)
    const ticket = snapshot.getTicket(requestId)
    const { deploymentId } = ticket
    if (channel !== ticket.channel || ticket.status !== 'ready') throw new Error('No verified candidate in this channel')
    if (action === 'promote' && snapshot.channels[channel].latest?.requestId !== requestId) {
      throw new Error('Stale release cannot be promoted')
    }
    await verifyCandidate(ticket, action)
    const previous = await requireCurrent(snapshot, channel)
    const identity = { channel, operationId, requestId, deploymentId }
    const priorFailure = snapshot.channels.production.lastFailure
    const claimedAt = Date.now()
    if (channel === 'production' && priorFailure && claimedAt <= priorFailure.requestedAt) {
      throw new Error('Release clock has not advanced past the previous job')
    }
    if (!await appendEvent(store, { type: 'begin', ...identity, action, previous, claimedAt })) {
      throw new Error('Duplicate claim. Reconcile without resending.')
    }
    // A crash on either side of dispatch always leaves a lock, never permission to repeat the POST.
    await verifyCandidate(ticket, action)
    if (!await appendEvent(store, { type: 'dispatch', ...identity })) throw new Error('Dispatch not confirmed')
    await provider.switchTraffic(action, ticket, previous, async () => {
      const fresh = await readSnapshot(store)
      const pending = fresh.channels[channel].pending
      if (!pending?.dispatched || pending.operationId !== operationId || pending.deploymentId !== deploymentId) {
        throw new Error('Lost traffic claim')
      }
      if (action === 'promote') await store.verifySource(ticket)
    }, priorFailure)
    await appendEvent(store, { type: 'ack', ...identity })
    return reconcile(channel, operationId, requestId)
  }

  return { stage, checkBuild, changeTraffic, reconcile, resolveFailure, recoverBinding, cancelUnsent, auditQueue }
}
