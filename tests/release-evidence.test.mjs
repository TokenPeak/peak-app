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

test('accepts the run-name that GitHub returns as the run name on both channels', async () => {
  for (const channel of ['production', 'dev']) {
    const value = fixture(channel)
    assert.equal(value.run.name, 'peak-push-' + value.ticket.commit)
    assert.equal(value.run.display_title, value.run.name)
    assert.equal(value.prRun.name, 'peak-pr-7-' + evidenceIds.testMerge)
    assert.equal(value.prRun.display_title, value.prRun.name)
    assert.match(await verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run), /^[0-9a-f]{64}$/)
  }
})

// The same run is served by the list and by the run endpoint, so each change reaches every read.
const pushRunFailures = {
  'the workflow name instead of its run-name': value => { value.run.name = 'Verify Peak' },
  'the name of another commit': value => { value.run.name = 'peak-push-' + evidenceIds.base },
  'the title of another commit': value => { value.run.display_title = 'peak-push-' + evidenceIds.base },
  'name and title of another commit': value => { value.run.name = value.run.display_title = 'peak-push-' + evidenceIds.base },
  'the name of a manual run': value => { value.run.name = 'peak-workflow_dispatch-' + value.ticket.commit },
  'name and title of a PR run': value => { value.run.name = value.run.display_title = value.prRun.display_title },
  'another workflow ID': value => { value.run.workflow_id++ },
  'another workflow path': value => { value.run.path = '.github/workflows/peak-p01-dev.yml' },
  'a PR event': value => { value.run.event = 'pull_request' },
  'a manual event': value => { value.run.event = 'workflow_dispatch' },
  'another head commit': value => { value.run.head_sha = evidenceIds.base },
  'the other channel branch': value => { value.run.head_branch = value.ticket.channel === 'dev' ? 'main' : 'dev' },
  'an unfinished run': value => { value.run.status = 'in_progress' },
  'a cancelled run': value => { value.run.conclusion = 'cancelled' },
}

for (const channel of ['production', 'dev']) {
  for (const [name, change] of Object.entries(pushRunFailures)) {
    test('rejects a ' + channel + ' push run with ' + name, async () => {
      const value = fixture(channel)
      change(value)
      await assert.rejects(verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run),
        /^Error: Untrusted push verification run$/)
    })
  }
}

const prRunFailures = {
  'the workflow name instead of its run-name': value => { value.prRun.name = 'Verify Peak' },
  'the name of another test merge': value => { value.prRun.name = 'peak-pr-7-' + evidenceIds.base },
  'the name of another PR': value => { value.prRun.name = 'peak-pr-8-' + evidenceIds.testMerge },
  'the name of a push run': value => { value.prRun.name = 'peak-push-' + evidenceIds.head },
  'another workflow ID': value => { value.prRun.workflow_id++ },
  'another workflow path': value => { value.prRun.path = '.github/workflows/peak-p01-dev.yml' },
  'a push event': value => { value.prRun.event = 'push' },
  'another head commit': value => { value.prRun.head_sha = evidenceIds.base },
  'an unfinished run': value => { value.prRun.status = 'in_progress' },
  'a failed run': value => { value.prRun.conclusion = 'failure' },
}

for (const [name, change] of Object.entries(prRunFailures)) {
  test('rejects a PR run with ' + name, async () => {
    const value = fixture()
    change(value)
    await assert.rejects(verifyReleaseEvidence(value.get, value.scope, value.ticket, value.run),
      /^Error: Untrusted PR verification run$/)
  })
}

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
