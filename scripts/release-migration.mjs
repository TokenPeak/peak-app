import { isDeepStrictEqual } from 'node:util'
import { getLedgerScope } from './git-ledger.mjs'
import { gitBlobSha, ledgerBytes, readLedger, readSnapshot } from './release.mjs'

// Review-only. There is intentionally no production workflow action for a policy
// change. The approved inputs and the output blob must be reviewed separately.
export async function planMigration({ current, proposed, currentScope, proposedScope, provider, approval }) {
  const allowedScope = {
    ...currentScope,
    gateDigest: proposedScope.gateDigest,
    verifySha256: proposedScope.verifySha256,
    mainGateSha256: proposedScope.mainGateSha256,
  }
  if (!isDeepStrictEqual(allowedScope, proposedScope) ||
      !isDeepStrictEqual(current.scope, getLedgerScope(currentScope)) ||
      !isDeepStrictEqual(proposed.scope, getLedgerScope(proposedScope)) ||
      current.initialVersion !== proposed.initialVersion) throw new Error('Migration cannot change release identities or series')

  const before = await readSnapshot(current)
  if (before.revision !== approval.previousBlobSha || current.scope.policyDigest !== approval.previousPolicy ||
      proposed.scope.policyDigest !== approval.nextPolicy) throw new Error('Unapproved migration inputs')
  const verifyTraffic = async () => {
    for (const channel of ['production', 'dev']) {
      const state = before.channels[channel]
      if (state.active || state.pending || state.lastFailure ||
          await provider.traffic(channel) !== state.current) throw new Error('Migration requires idle, reconciled channels')
    }
  }
  await verifyTraffic()
  const { evidenceDigest } = await proposed.verifySource({
    channel: 'production', commit: approval.reviewedCommit, runId: approval.runId,
  })
  const event = {
    type: 'migrate-policy', previousPolicy: approval.previousPolicy, nextPolicy: approval.nextPolicy,
    previousBlobSha: approval.previousBlobSha, reviewedCommit: approval.reviewedCommit, evidenceDigest,
  }
  const next = { ...before.ledger, events: [...before.ledger.events, event] }
  readLedger(next, proposed.initialVersion, proposed.scope)
  const bytes = ledgerBytes(next)
  if (bytes.length > 1024 * 1024) throw new Error('Ledger would exceed the size cap')
  await verifyTraffic()
  if ((await readSnapshot(current)).revision !== before.revision) throw new Error('Ledger changed during migration review')
  return { previousBlobSha: before.revision, nextBlobSha: gitBlobSha(bytes), ledger: next }
}

// Only an independently approved, byte-exact plan may be appended. Use a
// single conditional write. A lost acknowledgement never authorizes a retry.
export async function applyReviewedMigration(inputs, approvedOutputSha) {
  const plan = await planMigration(inputs)
  if (approvedOutputSha !== plan.nextBlobSha) throw new Error('Migration output has not been approved')
  const written = await inputs.current.compareAndSwap(plan.previousBlobSha, plan.ledger)
  if (written !== approvedOutputSha || (await readSnapshot(inputs.proposed)).revision !== written) {
    throw new Error('Migration unconfirmed. Reconcile manually before resuming.')
  }
  return written
}
