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
    if (await provider.traffic(channel) !== current) throw new Error('Traffic disagrees with the release ledger')
    return current
  }

  async function stage({ channel, commit, requestId, runId }) {
    requireCommit(commit)
    requireId(requestId, 'request ID')
    const before = await readSnapshot(store)
    await requireCurrent(before, channel)
    const reservation = { type: 'reserve', channel, commit, requestId, runId }
    const applied = await appendEvent(store, reservation)
    const snapshot = await readSnapshot(store)
    const ticket = snapshot.getTicket(requestId)
    if (!applied || ticket.status !== 'reserved') {
      throw new Error('Already reserved. Inspect the original request. Never repeat deployment creation.')
    }
    await requireCurrent(snapshot, channel)
    await store.verifySource(ticket)
    const deploymentId = await provider.create(ticket)
    requireDeploymentId(deploymentId)
    const observed = await provider.inspect({ ...ticket, deploymentId })
    if (observed.aliasAssigned || observed.readyState === 'READY') {
      throw new Error('Deployment bypassed its build binding')
    }
    await requireCurrent(snapshot, channel)
    await appendEvent(store, { type: 'bind', channel, requestId, deploymentId })
    return { requestId, deploymentId, version: ticket.version }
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
    const observedDeploymentId = await provider.assertServed(action, ticket, previous, claimedAt)
    if (action === 'promote') await store.verifySource(ticket)
    await appendEvent(store, { type: 'finish', channel, requestId, deploymentId, operationId, observedDeploymentId })
    return { status: 'confirmed', channel, deploymentId, version: ticket.version }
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
    const claimedAt = Date.now()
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
    })
    if (channel === 'dev') await appendEvent(store, { type: 'ack', ...identity })
    return reconcile(channel, operationId, requestId)
  }

  return { stage, checkBuild, changeTraffic, reconcile }
}
