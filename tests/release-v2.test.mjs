import assert from 'node:assert/strict'
import test from 'node:test'
import { makeGitLedger } from '../scripts/git-ledger.mjs'
import { verifyReleaseEvidence } from '../scripts/release-evidence.mjs'
import { makePrEvidence, makePushRun } from './helpers/pr-evidence-fixture.mjs'
import { config, makeFixture, secondCommit } from './helpers/release-fixture.mjs'

function makeEvidence() {
  const scope = { repository: 'sample/app', repoId: '12', workflowId: '21', mainGateWorkflowId: '22', gateAppBotId: '23' }
  const run = makePushRun(scope)
  const proof = makePrEvidence(scope, run)
  const ticket = { channel: 'production', commit: run.head_sha, runId: String(run.id) }
  const statusPath = 'commits/' + proof.ids.testMerge + '/statuses?per_page=100'
  const jobsFor = item => proof.data['actions/runs/' + item.id + '/attempts/' + item.run_attempt + '/jobs'].jobs
  return {
    ...proof, run, statusPath, statuses: proof.data[statusPath],
    prJobs: jobsFor(proof.prRun), pushJobs: jobsFor(run),
    verify: (get = proof.get) => verifyReleaseEvidence(get, scope, ticket, run),
  }
}

function fillFirstPage(proof, hasNextPage = true) {
  proof.status.id = 2100
  proof.pending.id = 2099
  for (let i = 0; i < 98; i++) proof.statuses.push({ id: 2098 - i, state: 'success', context: 'Other' })
  proof.statuses.hasNextPage = hasNextPage
  proof.data[proof.statusPath + '&page=2'] = [{ id: 100, state: 'error', context: 'Other' }]
}

test('reviewed CI identity and complete single-page or paginated status histories are accepted', async () => {
  const proof = makeEvidence()
  assert.match(await proof.verify(), /^[a-f0-9]{64}$/)
  fillFirstPage(proof)
  assert.match(await proof.verify(), /^[a-f0-9]{64}$/)
  proof.statuses.hasNextPage = false
  proof.data[proof.statusPath + '&page=2'] = []
  assert.match(await proof.verify(), /^[a-f0-9]{64}$/)
})

const reject = {
  'wrong PR job head SHA': proof => { proof.prJobs[0].head_sha = proof.ids.final },
  'wrong push job head SHA': proof => { proof.pushJobs[1].head_sha = proof.ids.head },
  'duplicate PR job IDs': proof => { proof.prJobs[1].id = proof.prJobs[0].id },
  'duplicate push job IDs': proof => { proof.pushJobs[1].id = proof.pushJobs[0].id },
  'one job ID used by two distinct runs': proof => { proof.pushJobs[1].id = proof.prJobs[0].id },
  'missing job identity': proof => { delete proof.prJobs[1].id },
  'unsafe integer job ID': proof => { proof.pushJobs[0].id = 2 ** 53 },
  'newer mixed-case revocation': proof => {
    proof.statuses.unshift({ ...proof.status, id: 99, context: 'pEAK / MAIN Gate', state: 'error' })
  },
  'earlier success followed by revocation': proof => {
    proof.statuses.push({ ...proof.status, id: 48, state: 'error' }, { ...proof.status, id: 47 })
  },
  'previous approval on the second page': proof => {
    fillFirstPage(proof)
    proof.data[proof.statusPath + '&page=2'] = [{ ...proof.status, id: 98, context: 'PEAK / MAIN GATE' }]
  },
  'no current marker visible to the V2 first-page check': proof => {
    fillFirstPage(proof)
    proof.data[proof.statusPath + '&page=2'] = [proof.status, proof.pending]
    proof.statuses.splice(0, 2, ...[3000, 2999].map(id => ({ id, state: 'success', context: 'Other' })))
  },
  'overlapping status pages': proof => {
    fillFirstPage(proof)
    proof.data[proof.statusPath + '&page=2'] = [proof.statuses[99]]
  },
  'missing page after full page without a Link header': proof => {
    fillFirstPage(proof, false)
    delete proof.data[proof.statusPath + '&page=2']
  },
  'short page with continuation': proof => { proof.statuses.hasNextPage = true },
  'empty promised page': proof => { fillFirstPage(proof); proof.data[proof.statusPath + '&page=2'] = [] },
  'duplicate unrelated status IDs': proof => {
    proof.statuses.push(...[1, 2].map(() => ({ id: 41, state: 'pending', context: 'Other' })))
  },
  'unknown gate state': proof => { proof.statuses.push({ ...proof.status, id: 19, state: 'unknown' }) },
  'ten full pages': proof => {
    fillFirstPage(proof)
    for (let page = 2; page <= 10; page++) {
      proof.data[proof.statusPath + '&page=' + page] = Array.from({ length: 100 }, (_, index) => ({
        id: 2100 - 100 * (page - 1) - index, state: 'success', context: 'Other',
      }))
    }
  },
}
for (const [name, mutate] of Object.entries(reject)) {
  test('release evidence rejects ' + name, async () => {
    const proof = makeEvidence()
    mutate(proof)
    await assert.rejects(proof.verify())
  })
}

test('push and PR job identities affect the reservation even when the attempt looks the same', async () => {
  for (const key of ['pushJobs', 'prJobs']) {
    const proof = makeEvidence()
    const previous = await proof.verify()
    proof[key][0].id++
    assert.notEqual(await proof.verify(), previous)
  }
})

test('a split pair is valid if success is still visible and the complete history is stable', async () => {
  const proof = makeEvidence()
  fillFirstPage(proof)
  proof.statuses.splice(0, 2)
  proof.statuses.unshift({ id: 3000, context: 'Other', state: 'pending' })
  proof.statuses.push(proof.status)
  proof.data[proof.statusPath + '&page=2'] = [proof.pending]
  assert.match(await proof.verify(), /^[a-f0-9]{64}$/)
})

test('a revocation while reading the last page is visible before acceptance', async () => {
  const proof = makeEvidence()
  fillFirstPage(proof)
  let reads = 0
  await assert.rejects(proof.verify(async path => {
    const response = await proof.get(path)
    if (path === proof.statusPath + '&page=2' && ++reads === 2) {
      proof.statuses[0] = { ...proof.status, id: 3000, state: 'error' }
    }
    return structuredClone(response)
  }))
})

test('author profile edits do not change a stable approval identity', async () => {
  const proof = makeEvidence()
  const digest = await proof.verify()
  proof.status.creator.avatar_url = 'https://example.invalid/changed'
  assert.equal(await proof.verify(), digest)
})

test('a job replacement or revocation during a verification read is rejected', async () => {
  for (const key of ['pushJobs', 'prJobs', 'statuses']) {
    const proof = makeEvidence()
    let reads = 0
    await assert.rejects(proof.verify(async path => {
      const response = await proof.get(path)
      const selected = key === 'statuses' ? response === proof.statuses : response.jobs === proof[key]
      if (selected && ++reads === 2) {
        if (key === 'statuses') proof.status.state = 'error'
        else proof[key][0].id++
      }
      return structuredClone(response)
    }))
  }
})

test('an attempt superseded during the job reads cannot be reserved', async () => {
  for (const event of ['pull_request', 'push']) {
    const proof = makeEvidence()
    await assert.rejects(proof.verify(async path => {
      const response = await proof.get(path)
      if (response.jobs === (event === 'push' ? proof.pushJobs : proof.prJobs)) {
        const key = Object.keys(proof.data).find(item => item.includes('?event=' + event))
        const history = proof.data[key]
        const run = history.workflow_runs[0]
        history.workflow_runs.push({ ...run, id: 78, run_number: run.run_number + 1, status: 'queued' })
        history.total_count++
      }
      return structuredClone(response)
    }))
  }
})

function transport(fixture, transform) {
  return makeGitLedger(fixture.scope, config.initialVersion, 'mock-writer', async (url, options) => {
    const response = await fixture.request(url, options)
    return transform(new URL(url), response)
  })
}

const nextLink = '<https://untrusted.invalid/ignored>; rel="next"'
test('the Git adapter rejects unexpected jobs pagination and short status pages with a next link', async () => {
  for (const suffix of ['/jobs', '/statuses']) {
    const fixture = makeFixture()
    const store = transport(fixture, (url, response) => {
      if (url.pathname.endsWith(suffix)) response.headers.set('Link', nextLink)
      return response
    })
    await assert.rejects(store.verifySource(fixture.source()), /pagination/)
  }
})

test('the Git adapter constructs the next status path locally and requires a promised page', async () => {
  const fixture = makeFixture()
  const ticket = fixture.source()
  const statusPath = Object.keys(fixture.state.evidence).find(key => key.includes('/statuses?'))
  const statuses = fixture.state.evidence[statusPath]
  const nextPage = statusPath + '&page=2'
  fillFirstPage({ status: statuses[0], pending: statuses[1], statuses, data: fixture.state.evidence, statusPath })
  let pages = 0
  const store = transport(fixture, (url, response) => {
    if (url.pathname.endsWith('/statuses')) {
      if (url.searchParams.has('page')) {
        assert.equal(url.search, '?per_page=100&page=2')
        pages++
      } else response.headers.set('Link', nextLink)
    }
    return response
  })
  await store.verifySource(ticket)
  assert.equal(pages, 2)
  fixture.state.evidence[nextPage] = []
  await assert.rejects(store.verifySource(ticket), /Incomplete status history/)
})

test('compare commit pagination does not invalidate a verified fast-forward summary after dispatch', async () => {
  const fixture = makeFixture()
  const ticket = fixture.source()
  fixture.state.heads.main = secondCommit
  fixture.state.comparisons.set(ticket.commit + '...' + secondCommit, {
    status: 'ahead', ahead_by: 2, behind_by: 0,
    base_commit: { sha: ticket.commit }, merge_base_commit: { sha: ticket.commit },
  })
  const store = transport(fixture, (url, response) => {
    if (url.pathname.includes('/compare/')) response.headers.set('Link', nextLink)
    return response
  })
  await assert.rejects(store.verifySource(ticket), /branch head/)
  assert.equal((await store.verifySource(ticket, { afterDispatch: true })).observedHead, secondCommit)
})

test('a replaced job between binding and promotion blocks dispatch', async () => {
  const fixture = makeFixture()
  const ticket = await fixture.ready()
  fixture.state.evidence['actions/runs/31/attempts/2/jobs'].jobs[1].id++
  await assert.rejects(fixture.change(ticket, 'changed-jobs'))
  assert.equal(fixture.state.switches, 0)
})
