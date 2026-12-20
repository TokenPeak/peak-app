import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { makeLedgerReader } from './git-ledger.mjs'
import { readSnapshot, requireDeploymentId } from './release.mjs'
import { requireCommit } from './version.ts'

export function makeArtifactVersion(ticket) {
  const { version, channel, commit, ledgerBlobSha, requestId, deploymentId } = ticket
  requireDeploymentId(deploymentId)
  // Correlates a build attempt without publishing provider IDs or private ledger contents.
  const binding = createHash('sha256').update(JSON.stringify([ledgerBlobSha, requestId, deploymentId])).digest('hex')
  return { version, channel, commit, binding }
}

/** @returns {Promise<import('./version.ts').BuildVersion>} */
export async function resolveBuildVersion(config, env, request = fetch, wait = delay) {
  if (env.PEAK_RELEASE_RECORD !== undefined || env.PEAK_LEDGER_TOKEN || env.PEAK_VERCEL_TOKEN) {
    throw new Error('Caller-supplied release records and writer credentials are forbidden in builds')
  }
  const { VERCEL_ENV: environment, VERCEL_GIT_COMMIT_REF: ref, VERCEL_GIT_COMMIT_SHA: commit } = env
  if (!environment || environment === 'development') {
    if (env.VERCEL === '1' || env.VERCEL_DEPLOYMENT_ID || ref || commit || env.PEAK_LEDGER_READ_TOKEN) {
      throw new Error('Hosted builds cannot fall back to the local label')
    }
    return { version: config.localVersion + '-local', channel: 'local', commit: null }
  }
  if (!['production', 'preview'].includes(environment) || !ref || ref === 'release-ledger') {
    throw new Error('Unexpected hosted environment or source branch')
  }
  requireCommit(commit)
  // No numbered release exists until initialVersion is set, so dev and production builds are unnumbered too.
  if (config.initialVersion === null || (environment === 'preview' && ref !== 'dev')) {
    if (env.PEAK_LEDGER_READ_TOKEN) throw new Error('Do not grant ledger access to unnumbered builds')
    const base = config.initialVersion ?? config.localVersion
    return { version: base + '-preview.g' + commit.slice(0, 12), channel: 'preview', commit }
  }
  const channel = environment === 'production' ? 'production' : 'dev'
  if ((channel === 'production' && ref !== 'main') || env.VERCEL_GIT_PROVIDER !== 'github' ||
      !env.VERCEL_GIT_REPO_OWNER || !env.VERCEL_GIT_REPO_SLUG) {
    throw new Error('Expected the approved GitHub source branch')
  }
  const deploymentId = env.VERCEL_DEPLOYMENT_ID
  requireDeploymentId(deploymentId)
  const scope = {
    repository: env.VERCEL_GIT_REPO_OWNER + '/' + env.VERCEL_GIT_REPO_SLUG,
    repoId: env.VERCEL_GIT_REPO_ID, projectId: env.VERCEL_PROJECT_ID, teamId: env.PEAK_TEAM_ID,
    policyDigest: env.PEAK_RELEASE_POLICY_DIGEST,
  }
  const reader = makeLedgerReader(scope, config.initialVersion, env.PEAK_LEDGER_READ_TOKEN, request)
  // Creation starts Vercel before the writer gets its ID. Only wait on that
  // same pending reservation. A conflicting ID, source or request fails immediately.
  let pendingRequest
  for (let poll = 0; poll <= 5; poll++) {
    const snapshot = await readSnapshot(reader)
    const active = snapshot.channels[channel].active
    if (!active || active.commit !== commit || (pendingRequest && active.requestId !== pendingRequest)) break
    if (active.status === 'building' && active.deploymentId === deploymentId) {
      return makeArtifactVersion(snapshot.getTicket(active.requestId))
    }
    if (active.status !== 'reserved' || poll === 5) break
    pendingRequest = active.requestId
    await wait(2000)
  }
  throw new Error('This deployment has no active Git reservation for the requested commit')
}
