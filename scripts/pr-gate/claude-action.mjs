import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { forProvider, makeBatches } from './batches.mjs'
import { checkJobs, currentSnapshot, statusContext, verifyInputs } from './gate.mjs'
import { request } from './main.mjs'
import { digest, makeManifest } from './manifest.mjs'
import { assessReport, makePrompt, strictJson } from './review.mjs'
import schema from './schema.json' with { type: 'json' }

// Inactive candidate for anthropics/claude-code-action. It can record a review or block.
// It has no way to approve: a finished job proves neither a provider receipt nor that
// CI and reviews stay current until the merge.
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
    [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.VERIFY_RUN_ID].every(isId) &&
    [env.GITHUB_SHA, env.PR_HEAD_SHA].every(value => /^[0-9a-f]{40}$/.test(value)), 'Untrusted execution context')
  requireEvidence(/^claude-[a-z0-9][a-z0-9.-]{3,70}$/.test(env.PEAK_CLAUDE_MODEL) &&
    !env.PEAK_CLAUDE_MODEL.endsWith('-latest') && /^[0-9a-f]{64}$/.test(env.PEAK_VERIFY_SHA256),
  'Missing review configuration')
  // Debug logging makes the action print every SDK message. GitHub can switch it on for a rerun.
  requireEvidence(env.GITHUB_RUN_ATTEMPT === '1' && !env.RUNNER_DEBUG && !env.ACTIONS_STEP_DEBUG &&
    !env.ACTIONS_RUNNER_DEBUG, 'Rerun or debug logging')
  return {
    base: env.GITHUB_SHA, head: env.PR_HEAD_SHA, verifyRun: Number(env.VERIFY_RUN_ID),
    run: Number(env.GITHUB_RUN_ID), attempt: Number(env.GITHUB_RUN_ATTEMPT),
    model: env.PEAK_CLAUDE_MODEL, verifyDigest: env.PEAK_VERIFY_SHA256,
  }
}

async function checkOwnRun({ base, head, verifyRun, run: id, attempt }, get) {
  const run = await get('/actions/runs/' + id)
  requireEvidence(run.id === id && run.run_attempt === attempt && run.event === 'workflow_dispatch' &&
    run.path === workflowPath && run.head_branch === 'main' && run.head_sha === base &&
    run.repository?.full_name === repository && run.head_repository?.full_name === repository &&
    run.display_title === 'peak-claude-' + verifyRun + '-' + head &&
    run.actor?.type === 'User' && run.triggering_actor?.type === 'User', 'Untrusted review run')
}

// An earlier green on either SHA may still be used for a merge. Refuse to add to it.
async function requireNoApproval(sha, get) {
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
  requireEvidence(ci.id === target.verifyRun && ci.head_sha === target.head, 'Wrong CI run')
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
  // --bare would also skip settings, but it never reads a subscription token.
  return {
    prompt: makePrompt('claude', await inspect(target, get)),
    args: `--model ${target.model} --tools "" --disallowedTools "mcp__*" --restricted --strict-mcp-config ` +
      `--setting-sources user --no-session-persistence --json-schema '${JSON.stringify(schema)}'`,
  }
}

// Runs in a fresh job. Only the answer crosses over from the job that ran the action.
export async function recordReview(target, answer, get, log) {
  const review = await inspect(target, get)
  const { total_count: count, jobs } = await get('/actions/runs/' + target.run + '/attempts/' + target.attempt + '/jobs')
  requireEvidence(count === 3 && jobs.length === 3, 'Unexpected review jobs')
  for (const [name, step] of [['prepare', 'Prepare review input'],
    ['review', 'Check runner isolation'], ['review', 'Run Claude review'], ['review', 'Remove transcripts']]) {
    const matches = jobs.filter(job => job.name === name)
    const steps = matches[0]?.steps?.filter(item => item.name === step)
    requireEvidence(matches.length === 1 && steps?.length === 1 && matches[0].run_id === target.run &&
      matches[0].run_attempt === target.attempt && matches[0].head_sha === target.base &&
      [matches[0], steps[0]].every(item => item.status === 'completed' && item.conclusion === 'success'),
    'Missing or failed review job')
  }
  requireEvidence(typeof answer === 'string' && answer.length > 0 && answer.length <= 100000, 'Missing review answer')
  const { passed, findings } = assessReport(strictJson(answer), review)
  for (const { severity, category, file, line } of findings) {
    log('claude ' + severity + ' ' + category + ' file #' + file + ' line ' + line)
  }
  requireEvidence((await inspect(target, get)).id === review.id, 'Evidence changed during the check')
  return passed
    ? { state: 'error', description: 'Claude reported no blocking issue. No platform receipt, no merge approval.' }
    : { state: 'failure', description: 'Claude blocked this change' }
}

async function main(action, env) {
  const target = readRequest(env)
  const get = path => request('/repos/' + repository + path, env.GITHUB_TOKEN)
  if (action === 'prepare') {
    for (const [name, value] of Object.entries(await prepareReview(target, get))) {
      // The prompt holds untrusted patches. An unpredictable delimiter keeps them inside one output.
      const end = randomUUID()
      appendFileSync(env.GITHUB_OUTPUT, `${name}<<${end}\n${value}\n${end}\n`)
    }
  } else if (action === 'record') {
    const { description } = await recordReview(target, env.REVIEW_ANSWER, get, message => console.log(message))
    console.log(description)
    throw new Error('Not an approval')
  } else throw new Error('Unknown action')
}

if (import.meta.main) {
  main(process.argv[2], process.env).catch(() => {
    console.error('Claude Action candidate did not approve. It never authorizes a merge.')
    process.exitCode = 1
  })
}
