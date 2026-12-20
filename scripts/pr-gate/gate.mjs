import { digest, makeManifest, ManifestError } from './manifest.mjs'
import { reviewAll } from './batches.mjs'

export const statusContext = 'Peak / Main Gate'

const repository = 'TokenPeak/peak-app'
const workflowPath = '.github/workflows/verify.yml'

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message)
}

// The reviewed Verify Peak workflow sets run-name from the event number and github.sha.
// A PR title, a push to dev, or a workflow on another branch must never supply this proof.
// With a run-name, GitHub's API returns that title as the run's name too. The path and the
// workflow ID identify the workflow.
function identifyRun(run) {
  const match = /^peak-pr-([1-9][0-9]*)-([0-9a-f]{40})$/.exec(run.display_title)
  requireEvidence(match && ['Verify Peak', run.display_title].includes(run.name) && run.event === 'pull_request' &&
    run.path === workflowPath && run.head_branch === 'dev' &&
    run.head_repository?.full_name === repository && run.repository?.full_name === repository &&
    [run.id, run.run_number, run.run_attempt, run.workflow_id, Number(match[1])].every(n => Number.isSafeInteger(n) && n > 0) &&
    /^[0-9a-f]{40}$/.test(run.head_sha) && run.head_sha !== match[2], 'Wrong CI origin or missing merge SHA')
  return { number: Number(match[1]), merge: match[2] }
}

async function target(event, base, get, invalidate) {
  const { number, merge } = identifyRun(event)
  const pr = await get('/pulls/' + number)
  requireEvidence(pr.number === number && pr.state === 'open' &&
    pr.head.repo.full_name === repository && pr.base.repo.full_name === repository &&
    pr.head.ref === 'dev' && pr.base.ref === 'main' && pr.merge_commit_sha === merge &&
    pr.head.sha === event.head_sha && pr.base.sha === base &&
    /^[0-9a-f]{40}$/.test(base) && base !== merge, 'Stale or ineligible PR')
  const [live, list] = await Promise.allSettled([
    '/actions/runs/' + event.id,
    '/actions/workflows/verify.yml/runs?event=pull_request&head_sha=' + event.head_sha + '&per_page=100',
  ].map(async path => get(path)))
  const run = live.value
  const history = list.value
  const attempts = Array.isArray(history?.workflow_runs)
    ? history.workflow_runs.filter(item => item?.display_title === event.display_title) : []
  // A partial outage must not discard evidence that a delivery is already stale.
  const superseded = run?.id === event.id && (run.run_attempt > event.run_attempt ||
    (run.run_attempt === event.run_attempt && event.status !== 'completed' &&
      run.status === 'completed' && run.conclusion === 'success'))
  const completedInHistory = !run && event.status !== 'completed' && attempts.some(item =>
    item.id === event.id && item.run_number === event.run_number && item.run_attempt === event.run_attempt &&
    item.head_sha === event.head_sha && item.workflow_id === event.workflow_id &&
    item.status === 'completed' && item.conclusion === 'success')
  requireEvidence(!superseded && !completedInHistory && !attempts.some(item => item.run_number > event.run_number ||
    (item.id === event.id && item.run_attempt > event.run_attempt)), 'Superseded CI attempt')
  try {
    identifyRun(run)
    requireEvidence(Array.isArray(history?.workflow_runs), 'Unavailable CI history')
  } catch (error) {
    if (invalidate) await invalidate(merge)
    throw error
  }
  const advancing = event.status !== 'completed' && run.status !== 'completed'
  // A late early event can still revoke a prior green for this exact failed attempt.
  // It must not revoke a newer run, a newer attempt or a completed successful attempt.
  const endedUnsuccessfully = event.status !== 'completed' && run.status === 'completed' &&
    run.conclusion !== 'success'
  requireEvidence(run.id === event.id && run.run_number === event.run_number && run.run_attempt === event.run_attempt &&
    run.workflow_id === event.workflow_id && run.display_title === event.display_title &&
    run.head_sha === event.head_sha && (advancing || endedUnsuccessfully ||
      (run.status === event.status && run.conclusion === event.conclusion)), 'Superseded CI attempt')
  if (history.total_count !== history.workflow_runs.length ||
      !attempts.every(item => Number.isSafeInteger(item.run_number)) ||
      !attempts.some(item => item.id === run.id && item.run_attempt === run.run_attempt &&
        item.run_number === run.run_number)) {
    if (invalidate) await invalidate(merge)
    throw new Error('Incomplete CI history')
  }
  return { pr, run }
}

export async function currentSnapshot(event, base, get) {
  const { pr, run } = await target(event, base, get)
  const { number, merge_commit_sha: merge } = pr
  const [main, dev, commit, workflow] = await Promise.all([
    get('/git/ref/heads/main'), get('/git/ref/heads/dev'), get('/git/commits/' + merge),
    get('/actions/workflows/verify.yml'),
  ])
  requireEvidence(pr.draft === false && pr.mergeable === true &&
    dev.object.sha === pr.head.sha && main.object.sha === base &&
    commit.sha === merge && commit.parents.length === 2 && commit.parents[0].sha === base &&
    commit.parents[1].sha === pr.head.sha, 'Stale or ineligible PR')

  requireEvidence(workflow.id === event.workflow_id && workflow.path === workflowPath &&
    workflow.state === 'active' &&
    run.pull_requests?.some(link => link.number === number && link.head.sha === pr.head.sha &&
      link.base.sha === base),
  'Superseded or unrelated CI attempt')
  return pr
}

export function checkJobs(run, jobs) {
  requireEvidence(run.status === 'completed' && run.conclusion === 'success' &&
    jobs.total_count === 2 && jobs.jobs.length === 2 &&
    jobs.jobs.every(job => Number.isSafeInteger(job.id) && job.id > 0 && Array.isArray(job.steps)) &&
    jobs.jobs[0].id !== jobs.jobs[1].id, 'CI did not complete successfully')
  for (const node of [24, 26]) {
    const job = jobs.jobs.find(item => item.name === 'verify (' + node + ')')
    requireEvidence(job && job.head_sha === run.head_sha && job.run_id === run.id && job.run_attempt === run.run_attempt &&
      job.status === 'completed' && job.conclusion === 'success' &&
      ['Run npm ci --no-audit --no-fund', 'Run npm run check', 'Run node --test tests/integration/release.test.mjs'].every(name => {
        const matches = job.steps.filter(step => step.name === name)
        return matches.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success'
      }),
    'Missing or failed Node ' + node + ' verification')
  }
  return jobs.jobs.map(job => [job.name, job.id]).sort()
}

export async function verifyInputs(get, pr, expectedDigest) {
  const read = async path => {
    const file = await get('/contents/' + path + '?ref=' + pr.merge_commit_sha)
    requireEvidence(file.type === 'file' && file.encoding === 'base64' && file.size > 0, 'Missing CI input')
    const bytes = Buffer.from(file.content, 'base64')
    requireEvidence(bytes.length === file.size, 'Incomplete CI input')
    return bytes
  }
  const workflow = await read(workflowPath)
  requireEvidence(digest(workflow) === expectedDigest &&
    workflow.toString().split('\n').includes("run-name: peak-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || github.event_name }}-${{ github.sha }}"), 'Unapproved Verify Peak workflow')
  const { scripts } = JSON.parse((await read('package.json')).toString())
  requireEvidence(scripts?.check === 'npm run build' &&
    !Object.keys(scripts).some(name =>
      /^(?:(?:pre|post)(?:check(?::.*)?|test|build|lint)|(?:pre|post)?(?:install|prepare|dependencies)|prepublish)$/.test(name)) &&
    scripts.build === 'npm run check:source && tsc -b && vite build && npm run check:dist' &&
    scripts['check:source'] === 'npm run lint && npm test && npm run check:privacy && npm run check:assets && npm run check:docs' &&
    scripts.test === 'node --test tests/*.test.mjs' && scripts.lint === 'eslint .' &&
    scripts['check:privacy'] === 'node scripts/check-privacy.mjs' &&
    scripts['check:assets'] === 'node scripts/check-assets.mjs' &&
    scripts['check:docs'] === 'node scripts/check-docs.mjs' &&
    scripts['check:dist'] === 'node scripts/check-assets.mjs --dist', 'Missing or changed test chain')
}

// GitHub context names are case-insensitive. A foreign writer must not be able to
// hide a newer marker from our checks by changing case. Pin the App in the ruleset.
function matchesContext(status) {
  return status.context.toLowerCase() === statusContext.toLowerCase()
}

// A previously green SHA is spent, including if an earlier success was later revoked.
// Read bounded history and fail closed on incomplete pages. This is not a merge lock.
async function requireUnused(merge, get, pendingId, successId) {
  const ids = new Set()
  let promisedNext = false
  for (let page = 1; page <= 10; page++) {
    const path = '/commits/' + merge + '/statuses?per_page=100' + (page === 1 ? '' : '&page=' + page)
    const statuses = await get(path)
    requireEvidence(Array.isArray(statuses) && statuses.length <= 100 &&
      (!promisedNext || statuses.length > 0), 'Invalid status history')
    promisedNext = statuses.hasNextPage === true
    requireEvidence(!promisedNext || statuses.length === 100, 'Incomplete status page')
    for (const status of statuses) {
      requireEvidence(Number.isSafeInteger(status.id) && status.id > 0 && !ids.has(status.id),
        'Incomplete status history')
      ids.add(status.id)
      if (!matchesContext(status)) continue
      requireEvidence(['pending', 'error', 'failure', 'success'].includes(status.state), 'Invalid status')
      if (status.state === 'success' && status.id !== successId) {
        throw new ManifestError('Previous approval on this merge SHA. A fresh revision is required.')
      }
    }
    if (statuses.length < 100) {
      // Ten full pages cannot prove that the history is complete. Budget space
      // for our own success before issuing it, even when no other writer races us.
      requireEvidence(successId || ids.size <= 998, 'Not enough status history capacity')
      requireEvidence(ids.has(pendingId) && (!successId || ids.has(successId)), 'History lost current generation')
      return
    }
  }
  throw new Error('Too many statuses to verify')
}

// Status IDs act as generation markers. GitHub does not provide an atomic compare-and-set
// for commit statuses. Never renew approval once another publisher has replaced our marker.
async function latest(merge, get) {
  const statuses = await get('/commits/' + merge + '/statuses?per_page=100')
  const marker = statuses.find(matchesContext)
  requireEvidence(Number.isSafeInteger(marker?.id) && marker.id > 0, 'Missing current gate status')
  return marker
}

// Treat a previous failure as stale unless this same read also shows the
// success it supersedes, in GitHub's newest-first ordering, for our own bot.
async function hasNewerRevocation(merge, get, writer, successId) {
  if (!Number.isSafeInteger(successId)) return false
  const statuses = await get('/commits/' + merge + '/statuses?per_page=100')
  const own = statuses.filter(status => matchesContext(status) &&
    status.creator?.type === 'Bot' && status.creator.id === writer)
  return own.some(status => status.id === successId && status.state === 'success') &&
    Number.isSafeInteger(own[0].id) && own[0].id !== successId &&
    ['pending', 'error', 'failure'].includes(own[0].state)
}

// `simulation` is for offline tests only. The workflow entry point never sets it.
export async function runGate({ run, base, expectedDigest, getPolicyId, get, publish, review, log, simulation }) {
  const invalidate = sha => publish(sha, 'pending', 'Checking CI ' + run.id + ', attempt ' + run.run_attempt)
  const { pr } = await target(run, base, get, invalidate)
  const merge = pr.merge_commit_sha
  const pendingId = await invalidate(merge)
  // A matching ID from the authenticated POST ties the read-back to our actual
  // bot account. The bot user ID is different from the App and installation IDs.
  const pending = await latest(merge, get)
  const writer = pending.creator?.id
  requireEvidence(pending.id === pendingId && pending.state === 'pending' &&
    pending.creator?.type === 'Bot' && Number.isSafeInteger(writer) && writer > 0, 'Unconfirmed pending writer')
  async function confirm(id, state) {
    const marker = await latest(merge, get)
    requireEvidence(marker.id === id && marker.state === state &&
      marker.creator?.type === 'Bot' && marker.creator.id === writer, 'Gate status replaced or not yet visible')
  }
  if (run.status !== 'completed') return 'pending'

  async function checkpoint() {
    await currentSnapshot(run, base, get)
    await confirm(pendingId, 'pending')
  }

  const loadJobs = () => get('/actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs')
  let decision
  try {
    await checkpoint()
    await requireUnused(merge, get, pendingId)
    const jobs = checkJobs(run, await loadJobs())
    await verifyInputs(get, pr, expectedDigest)
    const policyId = await getPolicyId()
    requireEvidence(/^[0-9a-f]{64}$/.test(policyId), 'Missing reviewer configuration')
    const evidence = { jobs, policyId, workflowDigest: expectedDigest }
    const manifest = await makeManifest(pr, run, pendingId, get, evidence)
    decision = await reviewAll(manifest, review, checkpoint, log, simulation)
    if (decision.state === 'success') {
      requireEvidence(JSON.stringify(jobs) === JSON.stringify(checkJobs(run, await loadJobs())), 'CI jobs changed')
      await requireUnused(merge, get, pendingId)
    }
  } catch (error) {
    // Only fixed diagnostics, never untrusted text from providers, patches or HTTP errors.
    decision = { state: 'error', description: error instanceof ManifestError
      ? error.message : 'Missing or invalid gate evidence' }
    log(decision.description)
  }

  await checkpoint()
  if (decision.state !== 'success') {
    await publish(merge, decision.state, decision.description)
    throw new Error(decision.description)
  }

  let successId
  try {
    successId = await publish(merge, 'success', decision.description)
    await currentSnapshot(run, base, get)
    await requireUnused(merge, get, pendingId, successId)
    await confirm(successId, 'success')
    return 'success'
  } catch (error) {
    // A timed-out POST may have reached GitHub. Try to revoke a stale or unconfirmed
    // success without overwriting a known newer pending or failed decision.
    // A foreign failure/pending cannot revoke a green issued by our own App.
    const revoked = await hasNewerRevocation(merge, get, writer, successId).catch(() => false)
    if (!revoked) {
      await publish(merge, 'error', 'Approval could not be confirmed. Recheck this revision.')
    }
    throw error
  }
}
