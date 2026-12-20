import { digest, makeManifest, ManifestError, manifestReason } from './manifest.mjs'
import { isProxy } from 'node:util/types'
import { claimSimulation } from './review.mjs'
import { reviewAll } from './batches.mjs'
import { category, description, writeLog } from './diagnostics.mjs'

export const statusContext = 'Peak / Main Gate'

const repository = 'TokenPeak/peak-app'
const workflowPath = '.github/workflows/verify.yml'

const reasons = new WeakMap()
function gateFailure(reason) {
  const error = new Error(reason)
  reasons.set(error, reason)
  return error
}

function requireEvidence(condition, message) {
  if (!condition) throw gateFailure(message)
}

// The reviewed Verify Peak workflow sets run-name from the event number and github.sha.
// A PR title, a push to dev, or a workflow on another branch must never supply this proof.
function identifyRun(run) {
  const match = /^peak-pr-([1-9][0-9]*)-([0-9a-f]{40})$/.exec(run.display_title)
  requireEvidence(match && run.name === 'Verify Peak' && run.event === 'pull_request' &&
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
    throw gateFailure('Incomplete CI history')
  }
  return { pr, run }
}

async function currentSnapshot(event, base, get) {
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

function checkJobs(run, jobs) {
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

async function verifyInputs(get, pr, expectedDigest) {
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
  throw gateFailure('Too many statuses to verify')
}

// Status IDs act as generation markers. GitHub does not provide an atomic compare-and-set
// for commit statuses. Never renew approval once another publisher has replaced our marker.
async function latest(merge, get) {
  const statuses = await get('/commits/' + merge + '/statuses?per_page=100')
  const marker = statuses.find(matchesContext)
  requireEvidence(Number.isSafeInteger(marker?.id) && marker.id > 0, 'Missing current gate status')
  return marker
}

// A transport exception may include request or response material. Preserve
// failure and uncertain-write handling without forwarding the exception.
function guardedCall(callback, message) {
  return async (...args) => {
    try {
      return await callback(...args)
    } catch {
      throw gateFailure(message)
    }
  }
}

// Only a live invocation owns a scope. Never pass it to evidence, log or workflow callbacks.
const activeRuns = new WeakSet()
export function isGateRun(scope) {
  return activeRuns.has(scope)
}

export async function runGate(options) {
  const scope = Object.create(null)
  try {
    if (isProxy(options)) throw gateFailure('Invalid gate input')
    // Snapshot own data properties without invoking getters or following a
    // prototype. Use these exact identities, even across evidence awaits.
    const fields = Object.getOwnPropertyDescriptors(options)
    const readValue = key => {
      const field = Object.hasOwn(fields, key) && fields[key]
      return field && Object.hasOwn(field, 'value') ? field.value : undefined
    }
    const getPolicyId = readValue('getPolicyId')
    const review = readValue('review')
    const publish = readValue('publish')
    activeRuns.add(scope)
    scope.simulation = claimSimulation(scope, getPolicyId, review, publish)
    requireEvidence(scope.simulation, 'Offline plan required')
    return await evaluate({
      run: readValue('run'), base: readValue('base'), expectedDigest: readValue('expectedDigest'),
      get: readValue('get'), publish: scope.simulation.publish, log: readValue('log'),
    }, scope)
  } catch (error) {
    // Even malformed return objects and throwing accessors can fail outside
    // the operation that produced them. Only local diagnostics may escape.
    throw new Error(reasons.get(error) ?? manifestReason(error) ?? description(error) ?? 'Invalid gate input')
  } finally {
    activeRuns.delete(scope)
    scope.simulation?.close()
    scope.approval = null
    scope.finalProof = null
    scope.simulation = null
  }
}

async function evaluate({ run, base, expectedDigest, get: read, publish: write, log: report }, scope) {
  const get = guardedCall(read, 'Evidence read failed')
  const publish = guardedCall(write, 'Status publication not confirmed')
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
  async function confirm(id, state, readStatus = get) {
    const marker = await latest(merge, readStatus)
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
  let manifest
  try {
    await checkpoint()
    await requireUnused(merge, get, pendingId)
    const jobs = checkJobs(run, await loadJobs())
    await verifyInputs(get, pr, expectedDigest)
    const { policyId, reviewer } = await scope.simulation.prepare()
    requireEvidence(typeof policyId === 'string' && /^[0-9a-f]{64}$/.test(policyId), 'Missing reviewer configuration')
    const evidence = { jobs, policyId, workflowDigest: expectedDigest }
    manifest = await makeManifest(pr, run, pendingId, get, evidence)
    decision = await reviewAll(manifest, reviewer, checkpoint, report)
    if (decision.state === 'success') {
      requireEvidence(JSON.stringify(jobs) === JSON.stringify(checkJobs(run, await loadJobs())), 'CI jobs changed')
      await requireUnused(merge, get, pendingId)
    }
  } catch (error) {
    // Only fixed diagnostics, never untrusted text from providers, patches or HTTP errors.
    decision = { state: 'error', description:
      manifestReason(error) ?? description(error) ?? 'Missing or invalid gate evidence' }
    // Never invoke a failing logger recursively. The guarded status path below
    // must still run if the pending generation is current.
    if (!['logging', 'logTimeout'].includes(category(error))) {
      try {
        await writeLog(() => report(decision.description))
      } catch (logFailure) {
        decision.description = description(logFailure) ?? 'Gate logging failed'
      }
    }
  }

  await checkpoint()
  if (decision.state !== 'success') {
    await publish(merge, decision.state, decision.description)
    throw gateFailure(decision.description)
  }

  // Offline only. A receipt AND a fresh final check are required for eligibility.
  // The final public read is always of pending. No success is read back as an acknowledgement.
  async function validateVersion() {
    const latestPr = await currentSnapshot(run, base, get)
    const jobs = checkJobs(run, await loadJobs())
    const { policyId } = manifest.version.evidence
    await verifyInputs(get, latestPr, expectedDigest)
    const current = await makeManifest(latestPr, run, pendingId, get, { jobs, policyId, workflowDigest: expectedDigest })
    requireEvidence(current.id === manifest.id, 'Review version changed')
    await requireUnused(merge, get, pendingId)
    await confirm(pendingId, 'pending')
    return current.id
  }

  const staged = scope.simulation.stageApproval(merge, pendingId, manifest, writer)
  requireEvidence(staged, 'Authority capability unavailable')
  await requireUnused(merge, staged.read, pendingId, staged.id)
  await confirm(staged.id, 'success', staged.read)
  const approvedVersion = await validateVersion()
  scope.approval = { publish: write, commit: staged.commit, merge, pendingId, approvedVersion }

  // T1 stores a private decision. A missing receipt is never a negative or positive receipt.
  const receipt = staged.commit()
  requireEvidence(receipt !== null, 'Authority declined')
  requireEvidence(receipt !== undefined, 'Authority result unknown')
  // T2 accepts the operation-specific authority receipt; no consumer effect yet.
  const versionAtReceipt = await validateVersion()
  requireEvidence(receipt.operation === staged.operation && receipt.manifestId === versionAtReceipt &&
    receipt.binding === staged.binding && receipt.result === 'committed', 'Unconfirmed decision')
  const confirmation = staged.confirmPublisher(receipt)
  requireEvidence(confirmation, 'Publisher confirmation unavailable')
  // A publisher acknowledgement cannot stand in for the final evidence check.
  staged.beginFinal(confirmation)
  let finalId
  try {
    finalId = await validateVersion()
  } catch (error) {
    const rejected = ['Stale or ineligible PR', 'Review version changed', 'Superseded CI attempt']
      .includes(reasons.get(error))
    staged.blockFinal(rejected ? 'rejected' : 'unknown')
    throw error
  }
  // Private, one-use proof. No external read or callback between issue and consumption.
  const proof = Object.freeze({ operation: receipt.operation, binding: receipt.binding,
    manifestId: finalId, merge, pendingId, writer, result: 'passed' })
  scope.finalProof = proof
  requireEvidence(staged.consume(confirmation, proof) === true, 'Consumer unavailable')
  return 'success'
}
