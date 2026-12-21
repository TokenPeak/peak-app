import { createHash } from 'node:crypto'

const verifyWorkflowPath = '.github/workflows/verify.yml'
const gateWorkflowPath = '.github/workflows/main-gate.yml'
const gateContext = 'Peak / Main Gate'
const shaPattern = /^[0-9a-f]{40}$/
const digestPattern = /^[0-9a-f]{64}$/
const repositorySegment = /^(?!\.{1,2}$)[-\w.]+$/

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message)
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex')
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  }
  return value
}

function isId(value) {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
}

function sameId(value, expected) {
  return Number.isSafeInteger(value) && value > 0 && String(value) === expected
}

function validateScope(scope) {
  const repository = scope?.repository?.split('/')
  requireEvidence(scope && isId(scope.repoId) && isId(scope.workflowId) &&
    isId(scope.mainGateWorkflowId) && isId(scope.gateAppBotId) &&
    repository?.length === 2 && repository.every(part => repositorySegment.test(part)) &&
    digestPattern.test(scope.verifySha256) && digestPattern.test(scope.mainGateSha256),
  'Invalid release evidence scope')
}

// verify.yml sets run-name, so GitHub returns the same exact title as name and display_title.
// The path and workflow ID identify the workflow.
function validateRun(run, scope, ticket) {
  const branch = ticket.channel === 'production' ? 'main' : 'dev'
  const title = 'peak-push-' + ticket.commit
  requireEvidence(sameId(run?.id, ticket.runId) && sameId(run.workflow_id, scope.workflowId) &&
    run.name === title && run.path === verifyWorkflowPath && run.event === 'push' &&
    run.display_title === title && run.head_branch === branch &&
    run.head_sha === ticket.commit && run.head_repository?.full_name === scope.repository &&
    run.repository?.full_name === scope.repository && String(run.repository?.id) === scope.repoId &&
    String(run.head_repository?.id) === scope.repoId && run.status === 'completed' &&
    run.conclusion === 'success' && Number.isSafeInteger(run.run_number) && run.run_number > 0 &&
    Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0 &&
    Number.isFinite(Date.parse(run.run_started_at)) && Number.isFinite(Date.parse(run.updated_at)) &&
    Date.parse(run.run_started_at) <= Date.parse(run.updated_at),
  'Untrusted push verification run')
}

function checkJobs(run, jobs) {
  requireEvidence(jobs?.total_count === 2 && Array.isArray(jobs.jobs) && jobs.jobs.length === 2 &&
    jobs.jobs.every(job => Number.isSafeInteger(job?.id) && job.id > 0 && Array.isArray(job.steps)) &&
    jobs.jobs[0].id !== jobs.jobs[1].id, 'Incomplete or ambiguous verification jobs')
  const steps = [
    'Run npm ci --no-audit --no-fund',
    'Run npm run check',
  ]
  return [24, 26].map(node => {
    const job = jobs.jobs.find(item => item.name === 'verify (' + node + ')')
    requireEvidence(job?.head_sha === run.head_sha && job.run_id === run.id && job.run_attempt === run.run_attempt &&
      job.status === 'completed' && job.conclusion === 'success' &&
      steps.every(name => {
        const matches = job.steps?.filter(step => step.name === name)
        return matches?.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success'
      }),
    'Missing or failed verification job')
    return [job.name, job.id, job.head_sha]
  })
}

async function readJobs(get, run) {
  return checkJobs(run, await get('actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs'))
}

async function readStatusPage(get, merge, page) {
  const path = 'commits/' + merge + '/statuses?per_page=100' + (page === 1 ? '' : '&page=' + page)
  const records = await get(path)
  requireEvidence(Array.isArray(records) && records.length <= 100, 'Invalid status page')
  const hasNextPage = records.hasNextPage === true
  requireEvidence(!hasNextPage || records.length === 100, 'Truncated status page')
  // Bind immutable evidence only. A Bot profile or avatar can change independently.
  const statuses = records.map(({ id, context, state, creator, created_at, description, target_url }) => ({
    id, context, state, created_at, description, target_url, creator: { id: creator?.id, type: creator?.type },
  }))
  return { statuses, hasNextPage }
}

// GitHub status contexts are case-insensitive. A historical approval spends
// this merge SHA even if a newer failure or pending marker superseded it.
async function readGateHistory(get, merge) {
  const ids = new Set()
  const markers = []
  let promisedNext = false
  let firstPage
  for (let page = 1; page <= 10; page++) {
    const result = await readStatusPage(get, merge, page)
    const { statuses } = result
    requireEvidence(!promisedNext || statuses.length > 0, 'Incomplete status history')
    promisedNext = result.hasNextPage
    for (const status of statuses) {
      requireEvidence(Number.isSafeInteger(status?.id) && status.id > 0 && !ids.has(status.id) &&
        typeof status.context === 'string' && status.context.length > 0, 'Ambiguous status history')
      ids.add(status.id)
      if (status.context.toLowerCase() !== gateContext.toLowerCase()) continue
      requireEvidence(['success', 'pending', 'failure', 'error'].includes(status.state), 'Invalid gate state')
      requireEvidence(status.state !== 'success' || !markers.length, 'Spent merge SHA')
      markers.push(status)
    }
    if (page === 1) {
      requireEvidence(markers[0]?.state === 'success', 'Missing current gate approval')
      firstPage = JSON.stringify(result)
    }
    if (statuses.length < 100) {
      requireEvidence(markers.length >= 2, 'Missing gate status pair')
      if (page > 1) {
        requireEvidence(JSON.stringify(await readStatusPage(get, merge, 1)) === firstPage,
          'Gate status changed during pagination')
      }
      return markers
    }
  }
  throw new Error('Cannot prove complete status history')
}

async function readFile(get, path, ref) {
  const file = await get('contents/' + path + '?ref=' + ref)
  requireEvidence(file?.type === 'file' && file.encoding === 'base64' &&
    Number.isSafeInteger(file.size) && file.size > 0, 'Missing verification input')
  const bytes = Buffer.from(file.content, 'base64')
  requireEvidence(bytes.length === file.size, 'Incomplete verification input')
  return bytes
}

async function validateWorkflow(get, path, ref, expected) {
  const bytes = await readFile(get, path, ref)
  requireEvidence(hash(bytes) === expected, 'Unapproved workflow definition')
}

async function validateLatestRun(get, run, event, headSha) {
  const current = await get('actions/runs/' + run.id)
  validateRun(current, event.scope, event.ticket)
  requireEvidence(current.run_number === run.run_number && current.run_attempt === run.run_attempt &&
    current.run_started_at === run.run_started_at && current.updated_at === run.updated_at,
    'Push verification run changed')
  const branch = event.ticket.channel === 'production' ? 'main' : 'dev'
  const history = await get('actions/workflows/verify.yml/runs?event=push&branch=' + branch +
    '&head_sha=' + headSha + '&per_page=100')
  requireEvidence(Array.isArray(history.workflow_runs) &&
    history.total_count === history.workflow_runs.length &&
    history.workflow_runs.filter(item => item.id === run.id).length === 1 &&
    history.workflow_runs.some(item => item.id === run.id && item.run_attempt === run.run_attempt &&
      item.run_number === run.run_number && item.updated_at === run.updated_at &&
      item.conclusion === 'success' && item.status === 'completed') &&
    history.workflow_runs.every(item => Number.isSafeInteger(item.run_number) &&
      (item.id === run.id ? item.run_attempt === run.run_attempt : item.run_number < run.run_number)),
  'Superseded or incomplete push verification history')
}

async function validatePush(get, scope, ticket, run) {
  validateRun(run, scope, ticket)
  await validateLatestRun(get, run, { scope, ticket }, ticket.commit)
  const jobs = await readJobs(get, run)
  await validateWorkflow(get, verifyWorkflowPath, ticket.commit, scope.verifySha256)
  return jobs
}

function identifyPrRun(run, scope, number, head, merge) {
  const title = 'peak-pr-' + number + '-' + merge
  requireEvidence(Number.isSafeInteger(run?.id) && run.id > 0 && run.name === title && run.path === verifyWorkflowPath &&
    run.event === 'pull_request' && run.head_branch === 'dev' &&
    run.head_repository?.full_name === scope.repository && run.repository?.full_name === scope.repository &&
    String(run.repository?.id) === scope.repoId && String(run.head_repository?.id) === scope.repoId &&
    sameId(run.workflow_id, scope.workflowId) && run.head_sha === head &&
    run.display_title === title &&
    run.status === 'completed' && run.conclusion === 'success' &&
    Number.isSafeInteger(run.run_number) && run.run_number > 0 &&
    Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0 &&
    Number.isFinite(Date.parse(run.run_started_at)) && Number.isFinite(Date.parse(run.updated_at)) &&
    Date.parse(run.run_started_at) <= Date.parse(run.updated_at),
  'Untrusted PR verification run')
}

async function readPrAttempt(get, scope, pr, head, base) {
  const history = await get('actions/workflows/verify.yml/runs?event=pull_request&head_sha=' +
    head + '&per_page=100')
  requireEvidence(Array.isArray(history.workflow_runs) && history.total_count === history.workflow_runs.length,
    'Incomplete PR verification history')
  const title = 'peak-pr-' + pr.number + '-'
  const runs = history.workflow_runs.filter(item => item.display_title?.startsWith(title))
  requireEvidence(runs.length > 0 && runs.every(item => Number.isSafeInteger(item.run_number)),
    'Missing PR verification history')
  const approved = [...runs].sort((left, right) => right.run_number - left.run_number ||
    right.run_attempt - left.run_attempt)[0]
  const match = /^peak-pr-[1-9]\d*-([0-9a-f]{40})$/.exec(approved.display_title)
  requireEvidence(match, 'Missing test merge revision')
  const testMerge = match[1]
  identifyPrRun(approved, scope, pr.number, head, testMerge)
  requireEvidence(testMerge !== head && testMerge !== base &&
    runs.filter(item => item.run_number === approved.run_number).length === 1,
  'Superseded PR verification')
  const current = await get('actions/runs/' + approved.id)
  identifyPrRun(current, scope, pr.number, head, testMerge)
  requireEvidence(current.id === approved.id && current.run_number === approved.run_number &&
    current.run_started_at === approved.run_started_at &&
    current.run_attempt === approved.run_attempt && current.updated_at === approved.updated_at &&
    current.pull_requests?.some(link => link.number === pr.number &&
      link.head.sha === head && link.base.sha === base),
  'Unrelated or changed PR verification')
  return { current, testMerge }
}

async function validatePrEvidence(get, scope, ticket, pushRun, pushJobs) {
  const finalCommit = await get('git/commits/' + ticket.commit)
  requireEvidence(finalCommit?.sha === ticket.commit && finalCommit.parents?.length === 2 &&
    shaPattern.test(finalCommit.tree?.sha), 'Unsupported main commit shape')
  const [firstPage, secondPage] = await Promise.all([
    get('commits/' + ticket.commit + '/pulls?per_page=100&page=1'),
    get('commits/' + ticket.commit + '/pulls?per_page=100&page=2'),
  ])
  requireEvidence(Array.isArray(firstPage) && firstPage.length === 1 &&
    Array.isArray(secondPage) && secondPage.length === 0, 'Ambiguous or missing merged PR')
  const summary = firstPage[0]
  requireEvidence(Number.isSafeInteger(summary?.number) && summary.merge_commit_sha === ticket.commit,
    'Ineligible merged PR summary')
  const pr = await get('pulls/' + summary.number)
  const base = finalCommit.parents[0].sha
  const head = finalCommit.parents[1].sha
  requireEvidence(Number.isSafeInteger(pr.number) && pr.number === summary.number && pr.number > 0 && pr.state === 'closed' &&
    pr.merged === true && typeof pr.merged_at === 'string' && pr.merge_commit_sha === ticket.commit &&
    pr.head?.repo?.full_name === scope.repository && pr.base?.repo?.full_name === scope.repository &&
    sameId(pr.head.repo.id, scope.repoId) && sameId(pr.base.repo.id, scope.repoId) &&
    head !== base && ticket.commit !== base && ticket.commit !== head &&
    pr.head.ref === 'dev' && pr.base.ref === 'main' && pr.head.sha === head &&
    shaPattern.test(base) && shaPattern.test(head), 'Ineligible merged PR')

  const { current, testMerge } = await readPrAttempt(get, scope, pr, head, base)
  const prJobs = await readJobs(get, current)
  requireEvidence(new Set([...pushJobs, ...prJobs].map(([, id]) => id)).size === 4,
    'Reused verification job ID')
  await validateWorkflow(get, verifyWorkflowPath, testMerge, scope.verifySha256)

  const testCommit = await get('git/commits/' + testMerge)
  requireEvidence(testCommit?.sha === testMerge && testCommit.parents?.length === 2 &&
    testCommit.parents[0].sha === base && testCommit.parents[1].sha === head &&
    testCommit.tree?.sha === finalCommit.tree.sha, 'Final main tree differs from the reviewed test merge')

  const markers = await readGateHistory(get, testMerge)
  const historyDigest = hash(JSON.stringify(canonical(markers)))
  const [marker, pending] = markers
  const gateUrl = marker?.target_url && new URL(marker.target_url)
  const [owner, repository] = scope.repository.split('/')
  const gatePath = gateUrl?.pathname.split('/')
  const gateRunId = gateUrl?.origin === 'https://github.com' && gateUrl.search === '' && gateUrl.hash === '' &&
    gatePath?.length === 6 && gatePath[1] === owner && gatePath[2] === repository &&
    gatePath[3] === 'actions' && gatePath[4] === 'runs' && /^[1-9]\d*$/.test(gatePath[5])
    ? gatePath[5] : null
  const pendingText = 'Checking CI ' + current.id + ', attempt ' + current.run_attempt
  requireEvidence(marker && pending && marker.target_url === 'https://github.com/' + scope.repository + '/actions/runs/' + gateRunId &&
    marker.state === 'success' && pending?.state === 'pending' &&
    pending.description === pendingText && Number.isSafeInteger(marker.id) &&
    Number.isSafeInteger(pending.id) && pending.id > 0 && marker.id > pending.id &&
    markers.slice(2).every(item => Number.isSafeInteger(item.id) && item.id < pending.id) &&
    marker.description === 'Codex and Node 24/26 passed' && pending.creator?.type === 'Bot' &&
    marker.target_url === pending.target_url && marker.creator?.id === pending.creator?.id &&
    sameId(marker.creator?.id, scope.gateAppBotId) && marker.creator?.type === 'Bot' && gateRunId,
  'Missing, spoofed or superseded main gate status')
  const gateRun = await get('actions/runs/' + gateRunId)
  requireEvidence(sameId(gateRun?.id, gateRunId) && sameId(gateRun.workflow_id, scope.mainGateWorkflowId) &&
    gateRun.name === 'Peak release review' && gateRun.path === gateWorkflowPath &&
    gateRun.event === 'workflow_run' && gateRun.status === 'completed' &&
    gateRun.conclusion === 'success' && gateRun.head_branch === 'main' && gateRun.head_sha === base &&
    gateRun.repository?.full_name === scope.repository && String(gateRun.repository?.id) === scope.repoId &&
    gateRun.head_repository?.full_name === scope.repository &&
    String(gateRun.head_repository?.id) === scope.repoId &&
    Number.isSafeInteger(gateRun.run_number) && gateRun.run_number > 0 &&
    Number.isSafeInteger(gateRun.run_attempt) && gateRun.run_attempt > 0,
  'Untrusted main gate workflow run')
  const mergedAt = Date.parse(pr.merged_at)
  const prCompletedAt = Date.parse(current.updated_at)
  const pendingAt = Date.parse(pending.created_at)
  const successAt = Date.parse(marker.created_at)
  const gateStartedAt = Date.parse(gateRun.run_started_at)
  const gateCompletedAt = Date.parse(gateRun.updated_at)
  const pushStartedAt = Date.parse(pushRun.run_started_at)
  requireEvidence([mergedAt, prCompletedAt, pendingAt, successAt, gateStartedAt,
    gateCompletedAt, pushStartedAt].every(Number.isFinite) &&
    prCompletedAt <= pendingAt && gateStartedAt <= pendingAt &&
    pendingAt <= successAt && successAt <= gateCompletedAt &&
    gateCompletedAt <= mergedAt && mergedAt <= pushStartedAt,
  'Main gate evidence does not precede the merge and push')
  await validateWorkflow(get, gateWorkflowPath, gateRun.head_sha, scope.mainGateSha256)
  requireEvidence(JSON.stringify(prJobs) === JSON.stringify(await readJobs(get, current)), 'PR jobs changed')
  const latest = await readPrAttempt(get, scope, pr, head, base)
  requireEvidence(latest.testMerge === testMerge && latest.current.id === current.id &&
    latest.current.run_number === current.run_number && latest.current.run_attempt === current.run_attempt &&
    latest.current.updated_at === current.updated_at && latest.current.run_started_at === current.run_started_at,
  'PR verification changed')
  return {
    number: pr.number, base, head, testMerge, prJobs, historyDigest,
    testTree: testCommit.tree.sha, prRun: current.id, prAttempt: current.run_attempt,
    mergedAt: pr.merged_at, gateStatus: marker.id, gatePending: pending.id,
    gateStatusAt: marker.created_at, gateRun: gateRun.id,
    gateAttempt: gateRun.run_attempt, gateCompletedAt: gateRun.updated_at,
  }
}

export async function verifyReleaseEvidence(get, scope, ticket, run) {
  validateScope(scope)
  requireEvidence(ticket?.channel === 'dev' || ticket?.channel === 'production',
    'Invalid release evidence channel')
  requireEvidence(shaPattern.test(ticket.commit) && String(ticket.runId) === String(run?.id),
    'Invalid release evidence ticket')
  const pushJobs = await validatePush(get, scope, ticket, run)
  const evidence = ticket.channel === 'production'
    ? await validatePrEvidence(get, scope, ticket, run, pushJobs)
    : { devHead: ticket.commit }
  requireEvidence(JSON.stringify(pushJobs) === JSON.stringify(await readJobs(get, run)), 'Push jobs changed')
  await validateLatestRun(get, run, { scope, ticket }, ticket.commit)
  if (ticket.channel === 'production') {
    const finalHistory = await readGateHistory(get, evidence.testMerge)
    requireEvidence(evidence.historyDigest === hash(JSON.stringify(canonical(finalHistory))),
      'Gate status history changed')
  }
  return hash(JSON.stringify(canonical({
    schema: 2, repository: scope.repository, repoId: scope.repoId,
    workflow: scope.workflowId, verifySha256: scope.verifySha256,
    mainGateWorkflow: scope.mainGateWorkflowId, mainGateSha256: scope.mainGateSha256,
    gateAppBot: scope.gateAppBotId,
    ticket: { channel: ticket.channel, commit: ticket.commit, runId: String(ticket.runId) },
    push: { id: run.id, attempt: run.run_attempt, updatedAt: run.updated_at, jobs: pushJobs },
    evidence,
  })))
}
