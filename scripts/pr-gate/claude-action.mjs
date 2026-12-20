import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { forProvider, makeBatches } from './batches.mjs'
import { checkJobs, currentSnapshot, statusContext, verifyInputs } from './gate.mjs'
import { request } from './main.mjs'
import { digest, makeManifest } from './manifest.mjs'
import { makePrompt } from './review.mjs'
import schema from './schema.json' with { type: 'json' }

// Inactive candidate for anthropics/claude-code-action with a subscription token. This is not the
// managed Claude Code Review: GitHub's record shows that our own workflow ran the pinned action on
// protected main. It is no receipt from Anthropic, and nothing here can approve a merge.
const repository = 'TokenPeak/peak-app'
const workflowPath = '.github/workflows/peak-claude-review.yml'

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message)
}

// The workflow and this code must come from protected main, started there by hand.
// A pull_request run would take its workflow file, and so the secret, from the PR itself.
export function readRequest(env) {
  const isId = value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
  requireEvidence(env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA &&
    env.GITHUB_WORKFLOW_REF === repository + '/' + workflowPath + '@refs/heads/main' &&
    [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.VERIFY_RUN_ID, env.VERIFY_ATTEMPT].every(isId) &&
    [env.GITHUB_SHA, env.PR_HEAD_SHA].every(value => /^[0-9a-f]{40}$/.test(value)), 'Untrusted execution context')
  requireEvidence(/^claude-[a-z0-9][a-z0-9.-]{3,70}$/.test(env.PEAK_CLAUDE_MODEL) &&
    !env.PEAK_CLAUDE_MODEL.endsWith('-latest') && /^[0-9a-f]{64}$/.test(env.PEAK_VERIFY_SHA256),
  'Missing review configuration')
  // Debug logging makes the action print every SDK message. GitHub can switch it on for a rerun.
  requireEvidence(env.GITHUB_RUN_ATTEMPT === '1' && !env.RUNNER_DEBUG && !env.ACTIONS_STEP_DEBUG &&
    !env.ACTIONS_RUNNER_DEBUG, 'Rerun or debug logging')
  return {
    base: env.GITHUB_SHA, head: env.PR_HEAD_SHA, verifyRun: Number(env.VERIFY_RUN_ID),
    verifyAttempt: Number(env.VERIFY_ATTEMPT),
    run: Number(env.GITHUB_RUN_ID), attempt: Number(env.GITHUB_RUN_ATTEMPT),
    model: env.PEAK_CLAUDE_MODEL, verifyDigest: env.PEAK_VERIFY_SHA256,
  }
}

// GitHub records this title. The prepare job refuses it unless it matches the live CI attempt.
function makeTitle({ verifyRun, verifyAttempt, head }) {
  return ['peak-claude', verifyRun, verifyAttempt, head].join('-')
}

async function checkOwnRun({ base, run: id, attempt, ...target }, get) {
  const run = await get('/actions/runs/' + id)
  requireEvidence(run.id === id && run.run_attempt === attempt && run.event === 'workflow_dispatch' &&
    run.path === workflowPath && run.head_branch === 'main' && run.head_sha === base &&
    run.repository?.full_name === repository && run.head_repository?.full_name === repository &&
    run.display_title === makeTitle(target) &&
    run.actor?.type === 'User' && run.triggering_actor?.type === 'User', 'Untrusted review run')
  return run
}

// An earlier green on either SHA may still be used for a merge. Refuse to add to it.
export async function requireNoApproval(sha, get) {
  const statuses = await get('/commits/' + sha + '/statuses?per_page=100')
  requireEvidence(Array.isArray(statuses) && statuses.length < 100 && !statuses.hasNextPage &&
    !statuses.some(status => status.context.toLowerCase() === statusContext.toLowerCase() &&
      status.state === 'success'), 'Earlier approval or incomplete status history')
}

// Derives the review ID from live evidence only. Any change of head, base, test merge, CI attempt,
// review run, model or schema gives another ID, so an older answer cannot match.
async function inspect(target, get) {
  await checkOwnRun(target, get)
  const ci = await get('/actions/runs/' + target.verifyRun)
  requireEvidence(ci.id === target.verifyRun && ci.run_attempt === target.verifyAttempt &&
    ci.head_sha === target.head, 'Wrong CI run')
  const pr = await currentSnapshot(ci, target.base, get)
  const jobs = checkJobs(ci, await get('/actions/runs/' + ci.id + '/attempts/' + ci.run_attempt + '/jobs'))
  await verifyInputs(get, pr, target.verifyDigest)
  for (const sha of [pr.merge_commit_sha, target.head]) await requireNoApproval(sha, get)
  const batches = makeBatches(await makeManifest(pr, ci, null, get, {
    jobs, workflowDigest: target.verifyDigest, reviewRun: [target.run, target.attempt],
    policyId: digest(JSON.stringify([target.model, schema])),
  }))
  requireEvidence(batches.length === 1, 'Change too large for this candidate')
  return forProvider('claude', batches[0])
}

export async function prepareReview(target, get) {
  const review = await inspect(target, get)
  // --bare would also skip settings, but it never reads a subscription token.
  return {
    review_id: review.id,
    files: review.count,
    prompt: makePrompt('claude', review),
    args: `--model ${target.model} --tools "" --disallowedTools "mcp__*" --restricted --strict-mcp-config ` +
      `--setting-sources user --no-session-persistence --json-schema '${JSON.stringify(schema)}'`,
  }
}

const reviewSteps = ['Check runner isolation', 'Run Claude review', 'Check review answer',
  'Require no blocking finding', 'Remove transcripts']

// Reads GitHub's own record of the review runs for this head, never an answer. Runs on another base
// are not listed. One run per CI attempt: a second one could be a retry until the model passes.
export async function readActionReview(ci, pr, expectedDigest, get) {
  const file = await get('/contents/' + workflowPath + '?ref=' + pr.base.sha)
  requireEvidence(file.encoding === 'base64' && digest(Buffer.from(file.content, 'base64')) === expectedDigest,
    'Unreviewed workflow')
  const { total_count: count, workflow_runs: listed } = await get('/actions/workflows/peak-claude-review.yml/runs' +
    '?event=workflow_dispatch&head_sha=' + pr.base.sha + '&per_page=100')
  requireEvidence(listed.length === count, 'Incomplete review runs')
  const runs = listed.filter(run => run.head_branch === 'main' && run.display_title.endsWith('-' + pr.head.sha))
  requireEvidence(runs.length > 0 && runs.length <= 3, 'Missing or too many review runs')
  const reviews = await Promise.all(runs.map(async run => {
    const { total_count: total, jobs } = await get('/actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs')
    requireEvidence(jobs.length === total, 'Incomplete review jobs')
    const getJob = name => jobs.filter(job => job.name === name && job.run_id === run.id &&
      job.run_attempt === run.run_attempt && job.head_sha === pr.base.sha && job.status === 'completed')
    const [review] = getJob('review')
    const hasEnded = (name, conclusion) => {
      const steps = review?.steps.filter(step => step.name === name)
      return steps?.length === 1 && steps[0].status === 'completed' && steps[0].conclusion === conclusion
    }
    return {
      run,
      isBlocked: hasEnded('Check review answer', 'success') && hasEnded('Require no blocking finding', 'failure'),
      isClean: total === 3 && review?.conclusion === 'success' &&
        reviewSteps.every(name => hasEnded(name, 'success')) &&
        getJob('prepare')[0]?.conclusion === 'success' && getJob('record')[0]?.conclusion === 'failure',
    }
  }))
  // A finding stays blocking for this head and base, whatever a later run says. A rerun replaces
  // the listed attempt and can hide a finding, so any rerun of these reviews is invalid.
  if (reviews.some(review => review.isBlocked)) return 'BLOCK'
  requireEvidence(runs.every(run => run.run_attempt === 1), 'Repeated review run')
  const target = { base: pr.base.sha, head: pr.head.sha, verifyRun: ci.id, verifyAttempt: ci.run_attempt }
  const [own, ...repeated] = reviews.filter(({ run }) => run.display_title === makeTitle(target))
  requireEvidence(own?.isClean && !repeated.length, 'Missing, incomplete or repeated review')
  const live = await checkOwnRun({ ...target, run: own.run.id, attempt: 1 }, get)
  requireEvidence(live.conclusion === 'failure' &&
    Date.parse(live.run_started_at) > Date.parse(ci.run_started_at), 'Unfinished or older review run')
  return 'PASS'
}

async function main(action, env) {
  if (action !== 'prepare') throw new Error('Unknown action')
  const target = readRequest(env)
  const get = path => request('/repos/' + repository + path, env.GITHUB_TOKEN)
  for (const [name, value] of Object.entries(await prepareReview(target, get))) {
    // The prompt holds untrusted patches. An unpredictable delimiter keeps them inside one output.
    const end = randomUUID()
    appendFileSync(env.GITHUB_OUTPUT, `${name}<<${end}\n${value}\n${end}\n`)
  }
}

if (import.meta.main) {
  main(process.argv[2], process.env).catch(() => {
    console.error('Claude Action candidate did not approve. It never authorizes a merge.')
    process.exitCode = 1
  })
}
