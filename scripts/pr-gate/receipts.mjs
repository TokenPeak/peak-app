import { readFileSync } from 'node:fs'
import { readActionReview, requireNoApproval } from './claude-action.mjs'
import { checkJobs, currentSnapshot, verifyInputs } from './gate.mjs'
import { verifyPage } from './main.mjs'
import { digest } from './manifest.mjs'
import { strictJson } from './review.mjs'

// Reads what the two vendors' own GitHub Apps posted on a PR and binds it to the current
// revision and CI attempt. GitHub names the writer, so unlike a CLI session ID this cannot be
// claimed by another account. It is not connected to the gate and never approves: GitHub does
// not show which base a vendor reviewed, and a change after the last read goes unseen.
const api = 'https://api.github.com/repos/TokenPeak/peak-app'
const claudeCheck = 'Claude Code Review'
// From GET /apps/claude, /apps/chatgpt-codex-connector and /users/chatgpt-codex-connector[bot],
// read on 2026-12-20. Their owners are the anthropics and openai organizations.
const claudeAppId = 1236702
const codexAppId = 1144995
const codexUserId = 199175422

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

async function readClaude(pr, since, get) {
  const { total_count: count, check_runs: checks } = await get('/commits/' + pr.head.sha +
    '/check-runs?check_name=' + encodeURIComponent(claudeCheck) + '&filter=all&per_page=100')
  requireEvidence(checks.length > 0 && checks.length === count, 'Missing or incomplete checks')
  let isBlocked = false
  let isFresh = false
  for (const check of checks) {
    requireEvidence(check.name === claudeCheck && check.app.id === claudeAppId && check.head_sha === pr.head.sha &&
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

// OpenAI documents no format for a clean review. These two comments were observed on public PRs on
// 2026-12-20: a summary that Codex keeps editing, with the full SHA, and one receipt per clean
// review. GitHub's REST API does not name an editor, so only a receipt nobody edited counts.
const codexSummary = /^<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 (\{.*\}) -->\n/
const codexReceipt = /^<!-- codex-review-receipt:v1 -->\n\nCodex Review: Didn't find any major issues\.[^\n]*\n\n\*\*Reviewed commit:\*\* `([0-9a-f]{10})`\n/

async function readCodex(pr, startedAt, get) {
  const since = toTime(startedAt)
  const [reviews, comments] = await Promise.all([
    get('/pulls/' + pr.number + '/reviews?per_page=100'),
    get('/issues/' + pr.number + '/comments?since=' + startedAt + '&per_page=100'),
  ])
  requireEvidence([reviews, comments].every(list => Array.isArray(list) && list.length < 100), 'Incomplete reviews')
  const ownReviews = reviews.filter(review => review.user?.id === codexUserId && review.commit_id === pr.head.sha)
  requireEvidence(ownReviews.every(review => review.user.type === 'Bot' &&
    review.pull_request_url === api + '/pulls/' + pr.number &&
    ['COMMENTED', 'CHANGES_REQUESTED'].includes(review.state)), 'Foreign or withdrawn review')
  // Codex submits a review only to report findings.
  if (ownReviews.length) return 'BLOCK'
  // People can comment through the Codex App too. Only its bot account is the reviewer.
  const own = comments.filter(comment => comment.user?.id === codexUserId && comment.user.type === 'Bot' &&
    comment.performed_via_github_app?.id === codexAppId && comment.issue_url === api + '/issues/' + pr.number)
  const summaries = own.filter(comment => codexSummary.test(comment.body))
  requireEvidence(summaries.length === 1, 'Missing or ambiguous summary')
  const { code_review: code, security_review: security } = strictJson(codexSummary.exec(summaries[0].body)[1])
  if ([code, security].some(result => result?.commit_sha === pr.head.sha &&
    (result.has_any_findings || result.has_unresolved_findings))) return 'BLOCK'
  requireEvidence(code.commit_sha === pr.head.sha && code.status === 'completed' && code.has_any_findings === false &&
    code.has_unresolved_findings === false && toTime(summaries[0].updated_at) > since, 'No clean summary for this head')
  requireEvidence(own.some(comment => comment.created_at === comment.updated_at && toTime(comment.created_at) > since &&
    codexReceipt.exec(comment.body)?.[1] === pr.head.sha.slice(0, 10)), 'No clean receipt since this CI attempt')
  return 'PASS'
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
  // The managed review and our own Action run are different evidence. Neither stands in for the other.
  const [managed, action, codex] = await Promise.all([
    read(readClaude(pr, since, get)), read(readActionReview(run, pr, target.actionDigest, get)),
    read(readCodex(pr, run.run_started_at, get)),
  ])
  return { verdicts: [managed, action, codex], id: digest(JSON.stringify([pr.number, pr.head.sha, pr.base.sha, pr.merge_commit_sha,
    run.id, run.run_attempt, jobs, managed, action, codex])) }
}

// Returns fixed words only. Neither vendor text nor an error message leaves this function.
export async function checkReceipts(findTarget, get) {
  try {
    const target = await findTarget(get)
    const { verdicts, id } = await collect(target, get)
    requireEvidence((await collect(target, get)).id === id, 'Evidence changed')
    const [managed, action, codex] = verdicts
    return { state: verdicts.includes('BLOCK') ? 'failure' : 'error',
      description: 'claude-code-review ' + managed + ', claude-action ' + action + ', codex ' + codex + '. No merge approval.' }
  } catch {
    return { state: 'error', description: 'Platform evidence missing, stale or changed. No merge approval.' }
  }
}

// The newest Verify Peak run for the PR's current head and test merge.
export async function findRun(number, get) {
  requireEvidence(/^[1-9]\d{0,8}$/.test(number), 'Invalid PR number')
  const [pr, main] = await Promise.all([get('/pulls/' + number), get('/git/ref/heads/main')])
  const { workflow_runs: runs } = await get('/actions/workflows/verify.yml/runs?event=pull_request&head_sha=' +
    pr.head.sha + '&per_page=100')
  const [run] = runs.filter(item => item.display_title === 'peak-pr-' + number + '-' + pr.merge_commit_sha)
    .sort((a, b) => b.run_number - a.run_number)
  const digestOf = path => digest(readFileSync(new URL('../../.github/' + path, import.meta.url)))
  return { verifyRun: run.id, base: main.object.sha, verifyDigest: digestOf('workflows/verify.yml'),
    actionDigest: digestOf('drafts/peak-claude-review.yml') }
}

// The repository is public, so no credential is read or sent. Only GET requests are possible.
async function getPublic(path) {
  const response = await fetch(api + path, {
    headers: { Accept: 'application/vnd.github+json' }, redirect: 'error', signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error('GitHub request failed')
  const result = await response.json()
  verifyPage(path, result, response.headers.get('link'))
  return result
}

if (import.meta.main) {
  const { state, description } = await checkReceipts(get => findRun(process.argv[2], get), getPublic)
  console.log(state + ': ' + description)
  // Two clean reviews are still no approval, so no caller can take this command for one.
  process.exitCode = 1
}
