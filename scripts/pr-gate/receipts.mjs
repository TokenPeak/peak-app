import { readFileSync } from 'node:fs'
import { checkJobs, currentSnapshot, statusContext, verifyInputs } from './gate.mjs'
import { verifyPage } from './main.mjs'
import { digest } from './manifest.mjs'
import { strictJson } from './review.mjs'

// Reads what the Codex GitHub App posted on a PR and binds it to the current revision and
// CI attempt. GitHub names the writer, so unlike a CLI session ID this cannot be claimed by
// another account. It is not connected to the gate and never approves: GitHub does not show
// which base Codex reviewed, and a change after the last read goes unseen.
const api = 'https://api.github.com/repos/TokenPeak/peak-app'
// From GET /apps/chatgpt-codex-connector and /users/chatgpt-codex-connector[bot],
// read on 2026-12-20. Their owner is the openai organization.
const codexAppId = 1144995
const codexUserId = 199175422

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message)
}

function toTime(value) {
  requireEvidence(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) && !Number.isNaN(Date.parse(value)), 'Invalid time')
  return Date.parse(value)
}

// An earlier green on either SHA may still be used for a merge. Refuse to add to it.
async function requireNoApproval(sha, get) {
  const statuses = await get('/commits/' + sha + '/statuses?per_page=100')
  requireEvidence(Array.isArray(statuses) && statuses.length < 100 && !statuses.hasNextPage &&
    !statuses.some(status => status.context.toLowerCase() === statusContext.toLowerCase() &&
      status.state === 'success'), 'Earlier approval or incomplete status history')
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
  toTime(run.run_started_at)
  const codex = await readCodex(pr, run.run_started_at, get).catch(() => 'INVALID')
  return { codex, id: digest(JSON.stringify([pr.number, pr.head.sha, pr.base.sha, pr.merge_commit_sha,
    run.id, run.run_attempt, jobs, codex])) }
}

// Returns fixed words only. Neither vendor text nor an error message leaves this function.
export async function checkReceipts(findTarget, get) {
  try {
    const target = await findTarget(get)
    const { codex, id } = await collect(target, get)
    requireEvidence((await collect(target, get)).id === id, 'Evidence changed')
    return { state: codex === 'BLOCK' ? 'failure' : 'error', description: 'codex ' + codex + '. No merge approval.' }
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
  return { verifyRun: run.id, base: main.object.sha, verifyDigest: digestOf('workflows/verify.yml') }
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
  // A clean review is still no approval, so no caller can take this command for one.
  process.exitCode = 1
}
