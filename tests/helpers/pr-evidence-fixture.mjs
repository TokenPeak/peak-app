import { createHash } from 'node:crypto'

export const evidenceIds = {
  base: '1'.repeat(40), head: '2'.repeat(40), testMerge: '3'.repeat(40),
  final: '4'.repeat(40), tree: '5'.repeat(40), gateHead: '6'.repeat(40),
}

function file(value) {
  const bytes = Buffer.from(value)
  return { type: 'file', encoding: 'base64', size: bytes.length, content: bytes.toString('base64') }
}

function jobs(id, attempt, head) {
  return {
    total_count: 2,
    jobs: [24, 26].map(node => ({
      id: id * 100 + node, head_sha: head, name: 'verify (' + node + ')', run_id: id, run_attempt: attempt,
      status: 'completed', conclusion: 'success',
      steps: [
        'Run npm ci --no-audit --no-fund', 'Run npm run check',
      ].map(name => ({ name, status: 'completed', conclusion: 'success' })),
    })),
  }
}

export function makePrEvidence(scope, pushRun) {
  const ids = { ...evidenceIds, final: pushRun.head_sha }
  const verifyWorkflow = 'name: Verify Peak\n'
  const gateWorkflow = 'name: Peak release review\n'
  scope.verifySha256 = createHash('sha256').update(verifyWorkflow).digest('hex')
  scope.mainGateSha256 = createHash('sha256').update(gateWorkflow).digest('hex')
  const repo = { full_name: scope.repository, id: Number(scope.repoId) }
  const pr = {
    number: 7, state: 'closed', merged: true, merged_at: '2026-12-18T12:00:00Z',
    merge_commit_sha: ids.final, draft: false,
    head: { ref: 'dev', sha: ids.head, repo }, base: { ref: 'main', sha: ids.base, repo },
  }
  const prRun = {
    id: 31, run_number: 4, run_attempt: 2, workflow_id: Number(scope.workflowId),
    // GitHub's API returns the run-name as the name, as seen on the real runs of PR #2.
    name: 'peak-pr-7-' + ids.testMerge, path: '.github/workflows/verify.yml',
    display_title: 'peak-pr-7-' + ids.testMerge, event: 'pull_request',
    head_branch: 'dev', head_sha: ids.head, head_repository: repo, repository: repo,
    status: 'completed', conclusion: 'success',
    run_started_at: '2026-12-18T10:50:00Z', updated_at: '2026-12-18T11:00:00Z',
    pull_requests: [{ number: 7, head: { sha: ids.head }, base: { sha: ids.base } }],
  }
  const gateRun = {
    id: 41, run_number: 5, run_attempt: 1, workflow_id: Number(scope.mainGateWorkflowId),
    name: 'Peak release review', path: '.github/workflows/main-gate.yml',
    event: 'workflow_run', head_branch: 'main', head_sha: ids.base,
    head_repository: repo, repository: repo, status: 'completed', conclusion: 'success',
    run_started_at: '2026-12-18T10:58:00Z', updated_at: '2026-12-18T11:05:00Z',
  }
  const status = {
    id: 51, context: 'Peak / Main Gate', state: 'success', created_at: '2026-12-18T11:04:00Z',
    description: 'Codex and Node 24/26 passed',
    target_url: 'https://github.com/' + scope.repository + '/actions/runs/' + gateRun.id,
    creator: { id: Number(scope.gateAppBotId), type: 'Bot' },
  }
  const pending = {
    ...status, id: 50, state: 'pending', created_at: '2026-12-18T11:00:00Z',
    description: 'Checking CI ' + prRun.id + ', attempt ' + prRun.run_attempt,
  }
  const data = {
    ['actions/runs/' + pushRun.id]: pushRun,
    ['actions/runs/' + pushRun.id + '/attempts/' + pushRun.run_attempt + '/jobs']: jobs(pushRun.id, pushRun.run_attempt, pushRun.head_sha),
    ['actions/workflows/verify.yml/runs?event=push&branch=' + pushRun.head_branch +
      '&head_sha=' + pushRun.head_sha + '&per_page=100']:
      { total_count: 1, workflow_runs: [pushRun] },
    ['contents/.github/workflows/verify.yml?ref=' + pushRun.head_sha]: file(verifyWorkflow),
    ['git/commits/' + ids.final]: {
      sha: ids.final, parents: [{ sha: ids.base }, { sha: ids.head }], tree: { sha: ids.tree },
    },
    ['commits/' + ids.final + '/pulls?per_page=100&page=1']: [{ number: pr.number, merge_commit_sha: ids.final }],
    ['commits/' + ids.final + '/pulls?per_page=100&page=2']: [],
    ['pulls/' + pr.number]: pr,
    ['actions/workflows/verify.yml/runs?event=pull_request&head_sha=' + ids.head + '&per_page=100']:
      { total_count: 1, workflow_runs: [prRun] },
    ['actions/runs/' + prRun.id]: prRun,
    ['actions/runs/' + prRun.id + '/attempts/' + prRun.run_attempt + '/jobs']: jobs(prRun.id, prRun.run_attempt, prRun.head_sha),
    ['contents/.github/workflows/verify.yml?ref=' + ids.testMerge]: file(verifyWorkflow),
    ['git/commits/' + ids.testMerge]: {
      sha: ids.testMerge, parents: [{ sha: ids.base }, { sha: ids.head }], tree: { sha: ids.tree },
    },
    ['commits/' + ids.testMerge + '/statuses?per_page=100']: [status, pending],
    ['actions/runs/' + gateRun.id]: gateRun,
    ['contents/.github/workflows/main-gate.yml?ref=' + ids.base]: file(gateWorkflow),
  }
  async function get(path) {
    if (!Object.hasOwn(data, path)) throw new Error('Unavailable mock evidence: ' + path)
    return data[path]
  }
  return { get, data, pr, prRun, gateRun, status, pending, ids }
}

export function makePushRun(scope, channel = 'production') {
  const branch = channel === 'production' ? 'main' : 'dev'
  const commit = channel === 'production' ? evidenceIds.final : evidenceIds.head
  const repo = { full_name: scope.repository, id: Number(scope.repoId) }
  return {
    id: channel === 'production' ? 61 : 62, run_number: 8, run_attempt: 1,
    workflow_id: Number(scope.workflowId), name: 'peak-push-' + commit,
    path: '.github/workflows/verify.yml', display_title: 'peak-push-' + commit,
    event: 'push', head_branch: branch, head_sha: commit,
    head_repository: repo, repository: repo, pull_requests: [],
    status: 'completed', conclusion: 'success',
    run_started_at: '2026-12-18T12:01:00Z', updated_at: '2026-12-18T13:00:00Z',
  }
}
