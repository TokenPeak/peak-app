import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyReleaseEvidence } from '../scripts/release-evidence.mjs'
import { evidenceIds, makePrEvidence, makePushRun } from './helpers/pr-evidence-fixture.mjs'

function fixture(channel = 'production') {
  const scope = {
    repository: 'sample/app', repoId: '12', workflowId: '21',
    mainGateWorkflowId: '22', gateAppBotId: '23',
    verifySha256: '0'.repeat(64), mainGateSha256: '0'.repeat(64),
  }
  const run = makePushRun(scope, channel)
  const evidence = makePrEvidence(scope, run)
  const ticket = { channel, commit: run.head_sha, runId: String(run.id) }
  return { scope, run, ticket, ...evidence }
}

test('production evidence binds the actual main merge to reviewed PR, gate and push attempts', async () => {
  const value = fixture()
  const digest = await verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run)
  assert.match(digest, /^[0-9a-f]{64}$/)
  assert.equal(digest, await verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run))
  value.status.id++
  assert.notEqual(digest, await verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run))
})

test('later base-branch movement in PR details cannot replace the reviewed first parent', async () => {
  const value = fixture()
  value.pr.base.sha = evidenceIds.final
  assert.match(await verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run), /^[0-9a-f]{64}$/)
})

test('dev requires exact successful push evidence but no production PR proof', async () => {
  const value = fixture('dev')
  delete value.data['commits/' + evidenceIds.final + '/pulls?per_page=100&page=1']
  assert.match(await verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run), /^[0-9a-f]{64}$/)
})

const failures = {
  'octopus final commit': value => { value.data['git/commits/' + evidenceIds.final].parents.push({ sha: evidenceIds.testMerge }) },
  'ambiguous merged PR': value => { value.data['commits/' + evidenceIds.final + '/pulls?per_page=100&page=1'].push(value.pr) },
  'hidden second PR page': value => { value.data['commits/' + evidenceIds.final + '/pulls?per_page=100&page=2'].push(value.pr) },
  'squash-style final commit': value => { value.data['git/commits/' + evidenceIds.final].parents.pop() },
  'different final tree': value => { value.data['git/commits/' + evidenceIds.final].tree.sha = evidenceIds.base },
  'head no longer matches final parent': value => { value.pr.head.sha = evidenceIds.base },
  'unmerged PR': value => { value.pr.merged = false },
  'fork PR': value => { value.pr.head.repo.full_name = 'fork/app' },
  'wrong source branches': value => { value.pr.head.ref = 'feature' },
  'missing merged date': value => { value.pr.merged_at = null },
  'PR detail changed after list': value => { value.pr.merge_commit_sha = evidenceIds.base },
  'PR detail number differs from summary': value => { value.pr.number++ },
  'repository name reused for another ID': value => { value.pr.head.repo = { ...value.pr.head.repo, id: 42 } },
  'status URL contains credentials': value => {
    value.pending.target_url = value.status.target_url = value.status.target_url.replace('https://', 'https://unexpected@')
  },
  'different positive status text': value => { value.status.description = 'Other outcome' },
  'offline gate simulation text': value => { value.status.description = 'Synthetic simulation only. No merge approval.' },
  'a repeated check name hides an ignored failure': value => {
    const job = value.data['actions/runs/31/attempts/2/jobs'].jobs[0]
    job.steps.push({ ...job.steps[0], conclusion: 'failure' })
  },
  'two candidate attempts with the same run number': value => {
    const history = value.data['actions/workflows/verify.yml/runs?event=pull_request&head_sha=' + evidenceIds.head + '&per_page=100']
    history.total_count++
    history.workflow_runs.push({ ...value.prRun, id: 77 })
  },
  'superseded PR verification': value => {
    const history = value.data['actions/workflows/verify.yml/runs?event=pull_request&head_sha=' + evidenceIds.head + '&per_page=100']
    history.total_count++
    history.workflow_runs.push({ ...value.prRun, id: 99, run_number: value.prRun.run_number + 1 })
  },
  'incomplete PR history': value => {
    value.data['actions/workflows/verify.yml/runs?event=pull_request&head_sha=' + evidenceIds.head + '&per_page=100'].total_count++
  },
  'PR run changed': value => { value.prRun.run_attempt++ },
  'PR CI completed after gate marker': value => { value.prRun.updated_at = '2026-12-18T11:01:00Z' },
  'failed PR CI job': value => { value.data['actions/runs/31/attempts/2/jobs'].jobs[1].conclusion = 'skipped' },
  'unapproved Verify workflow': value => { value.scope.verifySha256 = 'f'.repeat(64) },
  'missing gate status': value => { value.data['commits/' + evidenceIds.testMerge + '/statuses?per_page=100'] = [] },
  'stale success behind pending': value => {
    value.data['commits/' + evidenceIds.testMerge + '/statuses?per_page=100'].unshift({ ...value.status, id: 52, state: 'pending' })
  },
  'missing adjacent pending marker': value => {
    value.data['commits/' + evidenceIds.testMerge + '/statuses?per_page=100'].pop()
  },
  'pending marker from other CI attempt': value => { value.pending.description = 'Checking CI 31, attempt 1' },
  'pending marker from other publisher': value => { value.pending.creator.id++ },
  'spoofed gate actor': value => { value.status.creator.id++ },
  'wrong gate target run': value => { value.status.target_url = 'https://github.com/other/app/actions/runs/41' },
  'gate target with query': value => { value.status.target_url += '?attempt=1' },
  'failed gate workflow': value => { value.gateRun.conclusion = 'failure' },
  'wrong gate workflow': value => { value.gateRun.workflow_id++ },
  'gate ran on unrelated main state': value => { value.gateRun.head_sha = evidenceIds.gateHead },
  'gate status predates current attempt': value => { value.gateRun.run_started_at = '2026-12-18T11:05:00Z' },
  'merge happened before gate completed': value => { value.pr.merged_at = '2026-12-18T11:03:00Z' },
  'push began before merge': value => { value.run.run_started_at = '2026-12-18T11:59:00Z' },
  'unapproved gate definition': value => { value.scope.mainGateSha256 = 'f'.repeat(64) },
  'push run from PR event': value => { value.run.event = 'pull_request' },
  'wrong push title': value => { value.run.display_title = 'peak-push-' + evidenceIds.base },
  'failed push attempt': value => { value.data['actions/runs/61/attempts/1/jobs'].jobs[0].conclusion = 'failure' },
  'superseded push run': value => {
    const history = value.data['actions/workflows/verify.yml/runs?event=push&branch=main&head_sha=' +
      evidenceIds.final + '&per_page=100']
    history.total_count++
    history.workflow_runs.push({ ...value.run, id: 63, run_number: value.run.run_number + 1 })
  },
}

for (const [name, change] of Object.entries(failures)) {
  test('rejects ' + name, async () => {
    const value = fixture()
    change(value)
    await assert.rejects(verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run))
  })
}
