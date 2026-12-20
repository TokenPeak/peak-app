import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { bumpVersion, isNewerVersion, parseVersion, requireCommit } from './version.ts'

export function requireId(value, name) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new Error(`Invalid ${name}`)
}

export function requireDeploymentId(value) {
  if (typeof value !== 'string' || !/^dpl_[A-Za-z0-9]+$/.test(value)) throw new Error('Invalid deployment ID')
}

export function ledgerBytes(ledger) {
  return Buffer.from(JSON.stringify(ledger) + '\n')
}

// GitHub Contents uses Git blob IDs, not commit IDs. Keep the exact bytes for CAS.
export function gitBlobSha(bytes) {
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
}

function makeChannel(current) {
  requireDeploymentId(current)
  return { current, releases: new Map(), promoted: new Set(), pending: null, active: null, latest: null, last: null, lastFailure: null }
}

function requireDigest(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Expected a SHA-256 digest')
}

export function makeLedger(initialVersion, scope, baseline) {
  parseVersion(initialVersion)
  requireDeploymentId(baseline.production)
  requireDeploymentId(baseline.dev)
  if (baseline.production === baseline.dev) throw new Error('Separate traffic baselines required')
  return { schema: 3, initialVersion, scope, baseline, events: [] }
}

function makeReleaseState(ledger) {
  const channels = { production: makeChannel(ledger.baseline.production), dev: makeChannel(ledger.baseline.dev) }
  const attempts = new Map()
  const deployments = new Map()
  const operations = new Map()
  // Highest production number ever reserved, including failed, canceled and rolled-back ones.
  let highest = null
  const devCounts = new Map()
  let currentPolicy = ledger.scope.policyDigest
  const policies = new Set([currentPolicy])

  // Null while production still serves the unversioned baseline.
  function getLiveCommit() {
    return deployments.get(channels.production.current)?.commit ?? null
  }

  function getNextVersion(impact) {
    const live = deployments.get(channels.production.current)
    const version = live ? bumpVersion(parseVersion(live.version), impact) : parseVersion(ledger.initialVersion)
    return highest && !isNewerVersion(version, highest) ? bumpVersion(highest, 'patch') : version
  }

  function apply(command, index) {
    const { type, channel, commit, requestId, deploymentId, operationId } = command
    if (type === 'migrate-policy') {
      const { previousPolicy, nextPolicy, previousBlobSha, reviewedCommit, evidenceDigest } = command
      requireDigest(nextPolicy)
      requireDigest(evidenceDigest)
      requireCommit(reviewedCommit)
      const prefix = { ...ledger, events: ledger.events.slice(0, index) }
      if (previousPolicy !== currentPolicy || policies.has(nextPolicy) ||
          previousBlobSha !== gitBlobSha(ledgerBytes(prefix)) ||
          Object.values(channels).some(item => item.active || item.pending)) {
        throw new Error('Unsafe or stale policy migration')
      }
      currentPolicy = nextPolicy
      policies.add(nextPolicy)
      for (const item of Object.values(channels)) item.latest = null
      return { type, previousPolicy, nextPolicy, previousBlobSha, reviewedCommit, evidenceDigest }
    }
    if (channel !== 'dev' && channel !== 'production') throw new Error('Invalid release channel')
    const state = channels[channel]
    requireId(requestId, 'request ID')
    const ticket = attempts.get(requestId)
    if (ticket && ticket.channel !== channel) throw new Error('Conflicting request channel')

    if (type === 'reserve') {
      requireCommit(commit)
      requireId(command.runId, 'verification run')
      const { evidenceDigest, impact, baseCommit, replaces } = command
      requireDigest(evidenceDigest)
      if (ticket) {
        if (commit !== ticket.commit || command.runId !== ticket.runId ||
            ticket.evidenceDigest !== evidenceDigest || ticket.impact !== impact ||
            ticket.baseCommit !== baseCommit || ticket.replaces !== replaces) throw new Error('Conflicting request')
        return null
      }
      if (state.pending || state.active) throw new Error('Resolve the outstanding request first')
      // The classification holds only for the live release it was compared with.
      if (baseCommit !== getLiveCommit()) throw new Error('Stale release classification')
      if (!(baseCommit === null ? ['initial'] : ['patch', 'minor', 'major']).includes(impact)) {
        throw new Error('Change does not authorize a release')
      }
      // A commit with the same published files takes over the number of the last
      // candidate. That candidate was never live and can no longer become live.
      const replaced = replaces === null ? null : attempts.get(replaces)
      if (replaces !== null && (!replaced || replaced !== state.last || replaced.commit === commit ||
          state.promoted.has(replaced.deploymentId) || (channel === 'dev' && replaced.baseCommit !== baseCommit))) {
        throw new Error('Cannot take over this release number')
      }
      let version = state.releases.get(commit)
      if (version) {
        if (state.latest?.commit !== commit || !['failed', 'canceled'].includes(state.latest.status)) {
          throw new Error('Only a failed latest build may be retried')
        }
        // A dev number names the production release it precedes. Renew it once that moved.
        if (channel === 'dev' && state.latest.baseCommit !== baseCommit) version = undefined
      } else version = replaced?.version
      if (!version) {
        const next = getNextVersion(impact)
        version = next.join('.')
        if (channel === 'production') highest = next
        else {
          const count = (devCounts.get(version) ?? 0) + 1
          devCounts.set(version, count)
          version += '-dev.' + count
        }
      }
      state.releases.set(commit, version)
      const event = { type, channel, commit, version, requestId, runId: command.runId, evidenceDigest,
        impact, baseCommit, replaces }
      const reservation = { ...event, status: 'reserved', index }
      state.active = state.latest = state.last = reservation
      attempts.set(requestId, reservation)
      return event
    }

    if (!ticket) throw new Error('Unknown reservation')
    // An unstarted action can only be canceled before the durable dispatch
    // marker. A racing worker has to win the same conditional append first.
    if (type === 'cancel-unsent') {
      if (operationId === null) {
        if (state.active !== ticket || ticket.status !== 'reserved' || ticket.createIndex != null) {
          throw new Error('Cannot cancel a creation that may have been sent')
        }
        ticket.status = 'canceled'
        state.active = null
      } else {
        requireId(operationId, 'operation ID')
        if (state.pending?.operationId !== operationId || state.pending.requestId !== requestId ||
            state.pending.dispatched) throw new Error('Cannot cancel a switch that may have been sent')
        state.pending = null
      }
      return { type, channel, requestId, operationId }
    }
    if (type === 'create-intent') {
      if (ticket !== state.active || ticket.status !== 'reserved' || ticket.createIndex != null ||
          !Number.isSafeInteger(command.startedAt) || command.startedAt <= 0) throw new Error('Invalid create intent')
      ticket.createIndex = index
      ticket.startedAt = command.startedAt
      return { type, channel, requestId, startedAt: command.startedAt }
    }
    requireDeploymentId(deploymentId)
    const identity = { channel, requestId, deploymentId }
    if (type === 'bind') {
      if (ticket.deploymentId === deploymentId) return null
      if (state.active !== ticket || ticket.status !== 'reserved' || ticket.createIndex == null || deployments.has(deploymentId) ||
          Object.values(ledger.baseline).includes(deploymentId)) throw new Error('Invalid deployment binding')
      ticket.deploymentId = deploymentId
      ticket.status = 'building'
      deployments.set(deploymentId, ticket)
      return { type, ...identity }
    }

    if (deployments.get(deploymentId) !== ticket) throw new Error('Deployment does not match reservation')
    if (type === 'build') {
      const { status, digest } = command
      if (!['ready', 'failed', 'canceled'].includes(status)) throw new Error('Not a terminal build state')
      if (status === 'ready' ? !/^[a-f0-9]{64}$/.test(digest) : digest !== null) throw new Error('Invalid artifact digest')
      if (ticket.status === status && ticket.digest === digest) return null
      if (state.active !== ticket || ticket.status !== 'building') throw new Error('Conflicting build outcome')
      Object.assign(ticket, { status, digest })
      state.active = null
      return { type, ...identity, status, digest }
    }

    if (ticket.status !== 'ready') throw new Error('Expected a verified artifact')
    requireId(operationId, 'operation ID')
    const operation = operations.get(operationId)
    if (operation && operation.requestId !== requestId) throw new Error('Conflicting operation ID')
    if (type === 'begin') {
      const { action, previous, claimedAt } = command
      if (operation) {
        if (operation.action !== action) throw new Error('Conflicting action')
        return null
      }
      if (state.active || state.pending) throw new Error('Resolve the outstanding request first')
      if (previous !== state.current || previous === deploymentId) throw new Error('Traffic changed or already active')
      if (!Number.isSafeInteger(claimedAt) || claimedAt <= 0) throw new Error('Invalid claim time')
      if (action === 'promote') {
        if (state.latest !== ticket) throw new Error('Stale release cannot be promoted')
      } else if (action === 'rollback') {
        if (channel !== 'production' || !state.promoted.has(deploymentId)) {
          throw new Error('Rollback requires a previously live production deployment')
        }
      } else throw new Error('Invalid action')
      const event = { type, ...identity, operationId, action, previous, claimedAt }
      state.pending = { ...event, dispatched: false }
      operations.set(operationId, state.pending)
      return event
    }
    if (type === 'dispatch' && operation && state.pending === operation && !operation.dispatched) {
      operation.dispatched = true
      return { type, ...identity, operationId }
    }
    if (type === 'ack' && operation?.dispatched &&
        state.pending === operation && !operation.acknowledged) {
      operation.acknowledged = true
      return { type, ...identity, operationId }
    }
    if (type === 'failed-switch') {
      const { requestedAt, observedDeploymentId } = command
      if (channel !== 'production' || !operation?.acknowledged || state.pending !== operation ||
          observedDeploymentId !== operation.previous || observedDeploymentId !== state.current ||
          !Number.isSafeInteger(requestedAt) || requestedAt < operation.claimedAt ||
          requestedAt <= (state.lastFailure?.requestedAt ?? 0)) throw new Error('Unproved traffic failure')
      state.lastFailure = { fromDeploymentId: state.current, toDeploymentId: deploymentId,
        type: operation.action, requestedAt, jobStatus: 'failed' }
      state.pending = null
      return { type, ...identity, operationId, observedDeploymentId, requestedAt }
    }
    if (type !== 'finish' || !operation?.dispatched || state.pending !== operation ||
        (channel === 'dev' && !operation.acknowledged) ||
        command.observedDeploymentId !== deploymentId) throw new Error('No matching pending traffic change')
    const { observedHead } = command
    if (operation.action === 'promote') requireCommit(observedHead)
    else if (observedHead !== null) throw new Error('Rollback cannot authorize a new head')
    state.current = deploymentId
    state.promoted.add(deploymentId)
    if (operation.action === 'rollback' || observedHead !== ticket.commit) state.latest = null
    state.pending = null
    state.lastFailure = null
    return { type, ...identity, operationId, observedDeploymentId: deploymentId, observedHead }
  }
  return { apply, channels, attempts, deployments, operations, getLiveCommit, getPolicy: () => currentPolicy }
}

export function readLedger(ledger, initialVersion, scope) {
  const expected = makeLedger(initialVersion, { ...scope, policyDigest: ledger.scope.policyDigest }, ledger.baseline)
  requireDigest(ledger.scope.policyDigest)
  if (!Array.isArray(ledger.events) || !isDeepStrictEqual({ ...ledger, events: [] }, expected)) {
    throw new Error('Unexpected ledger schema, scope or version series')
  }
  const state = makeReleaseState(ledger)
  for (const [index, event] of ledger.events.entries()) {
    if (!isDeepStrictEqual(state.apply(event, index), event)) throw new Error('Inconsistent release history')
  }
  if (state.getPolicy() !== scope.policyDigest) throw new Error('Unexpected active ledger policy')
  // The revision recorded in provider metadata is the blob immediately after
  // this reservation, never the latest mutable tip or a caller-provided hash.
  function getTicket(requestId) {
    const ticket = state.attempts.get(requestId)
    if (!ticket) throw new Error('Unknown reservation')
    const prefix = { ...ledger, events: ledger.events.slice(0, ticket.index + 1) }
    const result = { ...ticket, ledgerBlobSha: gitBlobSha(ledgerBytes(prefix)) }
    if (ticket.createIndex != null) {
      const intent = { ...ledger, events: ledger.events.slice(0, ticket.createIndex + 1) }
      result.intentBlobSha = gitBlobSha(ledgerBytes(intent))
    }
    return result
  }
  return { ...state, getTicket }
}

export async function readSnapshot(store) {
  const { ledger, revision } = await store.read()
  if (revision !== gitBlobSha(ledgerBytes(ledger))) throw new Error('Ledger blob does not match its contents')
  return { ledger, revision, ...readLedger(ledger, store.initialVersion, store.scope) }
}

// Only an acknowledged conditional append can authorize a new external action.
// A later observer can reconcile, but cannot resend, an uncertain side effect.
export async function appendEvent(store, command, expectedRevision) {
  if (command.type === 'migrate-policy') throw new Error('Migration requires separate review')
  for (let retry = 0; retry < 12; retry++) {
    const snapshot = await readSnapshot(store)
    if (expectedRevision && snapshot.revision !== expectedRevision) throw new Error('Stale recovery snapshot')
    const event = snapshot.apply(command, snapshot.ledger.events.length)
    if (!event) return false
    const next = { ...snapshot.ledger, events: [...snapshot.ledger.events, event] }
    const revision = await store.compareAndSwap(snapshot.revision, next)
    if (revision === null) continue
    if (revision !== gitBlobSha(ledgerBytes(next))) throw new Error('Unconfirmed ledger write')
    return true
  }
  throw new Error('Release ledger contention limit reached')
}
