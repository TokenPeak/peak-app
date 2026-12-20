import { requireNoApproval } from './claude-action.mjs'
import { checkJobs, currentSnapshot, verifyInputs } from './gate.mjs'
import { digest } from './manifest.mjs'
import { strictJson } from './review.mjs'

// Offline candidate, connected to nothing. It reads what the two vendors' own GitHub Apps posted
// on a PR. GitHub names the writer, so unlike a CLI session ID this cannot be claimed by a job.
// It has no success result: Codex documents no pass signal, GitHub does not show which base a
// vendor reviewed, and a CI retry after the last read goes unseen.
const api = 'https://api.github.com/repos/TokenPeak/peak-app'
const claudeCheck = 'Claude Code Review'

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message)
}

function toTime(value) {
  requireEvidence(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) && !Number.isNaN(Date.parse(value)), 'Invalid time')
  return Date.parse(value)
}

// Format from the Claude Code docs, "Read the result from a script". Only the last line counts,
// because the lines above can quote names from the PR.
function countImportant(text) {
  const [, json] = /^<!-- bughunter-severity: (\{.*\}) -->$/.exec(text.split('\n').at(-1)) ?? []
  const counts = strictJson(json)
  requireEvidence(Object.keys(counts).sort().join() === 'nit,normal,pre_existing' &&
    Object.values(counts).every(count => Number.isSafeInteger(count) && count >= 0), 'Invalid severity counts')
  return counts.normal
}

async function readClaude(appId, pr, since, get) {
  const { total_count: count, check_runs: checks } = await get('/commits/' + pr.head.sha +
    '/check-runs?check_name=' + encodeURIComponent(claudeCheck) + '&filter=all&per_page=100')
  requireEvidence(checks.length > 0 && checks.length === count, 'Missing or incomplete checks')
  let isBlocked = false
  let isFresh = false
  for (const check of checks) {
    requireEvidence(check.name === claudeCheck && check.app.id === appId && check.head_sha === pr.head.sha &&
      check.url === api + '/check-runs/' + check.id && check.status === 'completed' &&
      check.pull_requests.some(link => link.number === pr.number && link.head.sha === pr.head.sha &&
        link.base.sha === pr.base.sha), 'Foreign, unfinished or unrelated check')
    const { title, text } = check.output
    // Both titles mean that an earlier review was kept, so this check is no review of this head.
    if (title.startsWith('Code review not repeated')) isBlocked = true
    else if (!title.endsWith('no new changes')) {
      requireEvidence(title && check.conclusion === 'neutral', 'Review did not finish')
      if (countImportant(text) > 0) isBlocked = true
      if (toTime(check.started_at) > since && toTime(check.completed_at) >= toTime(check.started_at)) isFresh = true
    }
  }
  requireEvidence(isBlocked || isFresh, 'No review since this CI attempt')
  return isBlocked ? 'BLOCK' : 'PASS'
}

async function readCodex(userId, pr, since, get) {
  const reviews = await get('/pulls/' + pr.number + '/reviews?per_page=100')
  requireEvidence(Array.isArray(reviews) && reviews.length < 100, 'Incomplete reviews')
  const own = reviews.filter(review => review.user?.id === userId && review.commit_id === pr.head.sha)
  requireEvidence(own.every(review => review.user.type === 'Bot' &&
    review.pull_request_url === api + '/pulls/' + pr.number &&
    ['APPROVED', 'COMMENTED', 'CHANGES_REQUESTED'].includes(review.state)), 'Foreign or withdrawn review')
  if (own.some(review => review.state === 'CHANGES_REQUESTED')) return 'BLOCK'
  requireEvidence(own.some(review => toTime(review.submitted_at) > since), 'No review since this CI attempt')
  // The docs describe a standard GitHub review but no way to tell a clean one. Never guess.
  return 'UNVERIFIED'
}

async function collect(target, get) {
  const run = await get('/actions/runs/' + target.verifyRun)
  requireEvidence(run.id === target.verifyRun, 'Wrong CI run')
  const pr = await currentSnapshot(run, target.base, get)
  const jobs = checkJobs(run, await get('/actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs'))
  await verifyInputs(get, pr, target.verifyDigest)
  for (const sha of [pr.merge_commit_sha, pr.head.sha]) await requireNoApproval(sha, get)
  // The run title names the test merge, so this attempt began after that base and head were merged.
  const since = toTime(run.run_started_at)
  const read = reader => reader.catch(() => 'INVALID')
  const [claude, codex] = await Promise.all([
    read(readClaude(target.claudeAppId, pr, since, get)), read(readCodex(target.codexUserId, pr, since, get)),
  ])
  return { claude, codex, id: digest(JSON.stringify([pr.number, pr.head.sha, pr.base.sha, pr.merge_commit_sha,
    run.id, run.run_attempt, jobs, claude, codex])) }
}

// Returns fixed words only. Neither vendor text nor an error message leaves this function.
export async function checkReceipts(target, get) {
  try {
    requireEvidence([target.verifyRun, target.claudeAppId, target.codexUserId].every(id =>
      Number.isSafeInteger(id) && id > 0), 'Missing pinned identities')
    const { claude, codex, id } = await collect(target, get)
    requireEvidence((await collect(target, get)).id === id, 'Evidence changed')
    return { state: [claude, codex].includes('BLOCK') ? 'failure' : 'error',
      description: 'claude ' + claude + ', codex ' + codex + '. No merge approval.' }
  } catch {
    return { state: 'error', description: 'Platform evidence missing, stale or changed. No merge approval.' }
  }
}
