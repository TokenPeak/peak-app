import { checkChangelog, getExpectedVersion, getHighestImpact, readReleases } from './changelog.mjs'
import { requireCommit } from './version.ts'

// Production releases are the newest CHANGELOG.md section, reviewed in the dev-to-main pull request.
// Builds read no ledger, deployment ID or API credential.
/** @returns {import('./version.ts').BuildVersion} */
export function resolveSiteVersion(config, changelog, env) {
  if (env.PEAK_RELEASE_RECORD !== undefined || env.PEAK_LEDGER_TOKEN || env.PEAK_VERCEL_TOKEN ||
      env.PEAK_LEDGER_READ_TOKEN) {
    throw new Error('Builds take no release records or ledger credentials')
  }
  const { VERCEL_ENV: environment, VERCEL_GIT_COMMIT_REF: ref, VERCEL_GIT_COMMIT_SHA: commit } = env
  if (!environment || environment === 'development') {
    if (env.VERCEL === '1' || env.VERCEL_DEPLOYMENT_ID || ref || commit) {
      throw new Error('Hosted builds cannot fall back to the local label')
    }
    return { version: config.localVersion + '-local', channel: 'local', commit: null }
  }
  if (!['production', 'preview'].includes(environment) || !ref || ref === 'release-ledger') {
    throw new Error('Unexpected hosted environment or source branch')
  }
  requireCommit(commit)
  if (checkChangelog(changelog, config.initialVersion).length) throw new Error('Invalid changelog')
  const { sections, unreleased } = readReleases(changelog)
  if (environment === 'preview') {
    // Label previews with the version the pending entries would release. A label only, never a release.
    const latest = sections[0]?.version
    const impact = getHighestImpact(unreleased)
    const planned = !latest ? config.initialVersion ?? config.localVersion
      : impact === 'none' ? latest : getExpectedVersion(latest, impact, config.initialVersion)
    const channel = ref === 'dev' ? 'dev' : 'preview'
    return { version: planned + '-' + channel + '.g' + commit.slice(0, 12), channel, commit }
  }
  if (ref !== 'main' || env.VERCEL_GIT_PROVIDER !== 'github' || !env.VERCEL_GIT_REPO_OWNER || !env.VERCEL_GIT_REPO_SLUG) {
    throw new Error('Expected the approved GitHub source branch')
  }
  const [top, previous] = sections
  if (unreleased.length) throw new Error('Production builds need an empty Unreleased section')
  if (!top || top.version !== getExpectedVersion(previous?.version, getHighestImpact(top.entries), config.initialVersion)) {
    throw new Error('The newest changelog version does not follow from its entries')
  }
  // Nothing enforces the Codex code review or a successful verification run of this
  // exact commit before merges to main, and nothing checks the artifact before automatic domain assignment.
  // Replace this line with `return { version: top.version, channel: 'production', commit }` only together
  // with that enforcement.
  throw new Error(`Production ${top.version} is blocked until the Codex code review and the verification run of its exact commit are enforced`)
}
