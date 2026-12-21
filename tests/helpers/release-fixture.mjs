import assert from 'node:assert/strict'
import { makeCoordinator } from '../../scripts/coordinator.mjs'
import { getGateDigest, getLedgerScope, makeGitLedger } from '../../scripts/git-ledger.mjs'
import { gitBlobSha, ledgerBytes, makeLedger, readSnapshot } from '../../scripts/release.mjs'
import { resolveBuildVersion } from '../../scripts/build-version.mjs'
import { formatVersionLabel } from '../../scripts/version.ts'
import { makeVercelProvider } from '../../scripts/vercel.mjs'
import { makePrEvidence, makePushRun } from './pr-evidence-fixture.mjs'

export const config = { initialVersion: '2.4.8', localVersion: '1.0.1' }
export const firstCommit = 'a'.repeat(40)
export const secondCommit = 'b'.repeat(40)
export const thirdCommit = 'c'.repeat(40)

export function makeChangelog(...entries) {
  const groups = Map.groupBy(entries, ([group]) => group)
  return '# Changelog\n\n## Unreleased\n' + [...groups].map(([group, items]) =>
    `\n### ${group}\n\n` + items.map(([, text]) => `- ${text}\n`).join('')).join('')
}

export function makeFixture() {
  const tree = ['.github/workflows/verify.yml', 'package.json', 'vercel.json', 'vite.config.ts', 'release.config.json']
    .map(path => ({ path, mode: '100644', type: 'blob', sha: thirdCommit }))
  const scope = {
    gateAppBotId: '808', mainGateWorkflowId: '346',
    gateDigest: getGateDigest(tree),
    repository: 'sample/app', repoId: '12', workflowId: '345', projectId: 'prj_mock',
    projectName: 'app', teamId: 'team_example', creatorId: 'user_mock',
    productionAliases: ['one.invalid', 'two.invalid'], devAlias: 'dev.invalid',
  }
  makePrEvidence(scope, makePushRun(scope))
  const baseline = { production: 'dpl_original', dev: 'dpl_test' }
  const aliases = { 'one.invalid': baseline.production, 'two.invalid': baseline.production, 'dev.invalid': baseline.dev }
  const project = {
    id: scope.projectId, name: scope.projectName, accountId: scope.teamId, autoAssignCustomDomains: false,
    link: { type: 'github', org: 'sample', repo: 'app', repoId: 12, productionBranch: 'main' },
    targets: { production: { id: baseline.production } }, lastAliasRequest: null,
  }
  const heads = { main: firstCommit, dev: firstCommit }
  const ledger = makeLedger(config.initialVersion, getLedgerScope(scope), baseline)
  const state = {
    // Each commit has its own published file and declares its own fix unless a test overrides it.
    published: new Map(),
    changelogs: new Map([firstCommit, secondCommit, thirdCommit].map((commit, index, commits) =>
      [commit, makeChangelog(...commits.slice(0, index + 1).map(item => ['Fixed', 'Sample ' + item[0]]))])),
    evidence: {}, tree, comparisons: new Map(), listing: null,
    ledger, aliases, project, heads, deployments: new Map(), files: new Map(), runs: new Map(),
    conflicts: 0, creates: 0, switches: 0, hook: null, loseReply: null, unavailable: false,
  }

  function source(commit = firstCommit, channel = 'production') {
    const runId = String(state.runs.size + 1)
    const ref = channel === 'production' ? 'main' : 'dev'
    const run = { ...makePushRun(scope, channel), id: Number(runId), head_sha: commit,
      head_branch: ref, name: 'peak-push-' + commit, display_title: 'peak-push-' + commit }
    state.runs.set(runId, run)
    const { data, ids } = makePrEvidence(scope, run)
    // The commit also names its tree, so that each revision can have different files.
    for (const id of [commit, ids.testMerge]) {
      const key = 'git/commits/' + id
      data[key] = { ...data[key], sha: id, tree: { sha: commit } }
    }
    Object.assign(state.evidence, data)
    return { commit, channel, requestId: 'build-' + runId, runId }
  }

  function reply(operation, body, status = 200) {
    if (state.loseReply === operation) {
      state.loseReply = null
      throw new Error('Simulated lost response')
    }
    return Response.json(body, { status })
  }

  // Only in-memory responses. Unexpected hosts, paths, and credential forwarding fail the test.
  async function request(input, options = {}) {
    const url = new URL(input)
    const path = url.pathname
    const method = options.method ?? 'GET'
    const auth = options.headers?.Authorization
    assert.equal(options.redirect, 'error')
    state.hook?.(url, method)
    if (url.host === 'api.github.com') {
      assert.ok(path.startsWith('/repos/sample/app/'))
      assert.ok(auth === 'Bearer mock-writer' || (auth === 'Bearer mock-reader' && method === 'GET'))
      if (path.includes('/compare/')) {
        const comparison = state.comparisons.get(path.split('/').at(-1))
        return comparison ? Response.json(comparison) : new Response(null, { status: 404 })
      }
      const key = path.slice('/repos/sample/app/'.length) + url.search
      if (Object.hasOwn(state.evidence, key)) return Response.json(state.evidence[key])
      if (path.includes('/git/trees/')) {
        const sha = path.split('/').at(-1)
        const blob = (file, id) => ({ path: file, mode: '100644', type: 'blob', sha: id })
        return Response.json({ sha, truncated: false, tree: [...tree,
          blob('src/App.tsx', state.published.get(sha) ?? sha),
          blob('CHANGELOG.md', gitBlobSha(Buffer.from(state.changelogs.get(sha)))),
        ] })
      }
      if (path.includes('/git/blobs/')) {
        const text = [...state.changelogs.values()].find(item => gitBlobSha(Buffer.from(item)) === path.split('/').at(-1))
        return Response.json({ encoding: 'base64', content: Buffer.from(text).toString('base64') })
      }
      if (path.includes('/git/ref/heads/')) {
        const ref = path.split('/').at(-1)
        return Response.json({ ref: 'refs/heads/' + ref, object: { type: 'commit', sha: heads[ref] } })
      }
      assert.equal(path, '/repos/sample/app/contents/releases.json')
      const bytes = ledgerBytes(state.ledger)
      const sha = gitBlobSha(bytes)
      if (method === 'GET') {
        assert.equal(url.searchParams.get('ref'), 'release-ledger')
        if (state.unavailable) return new Response(null, { status: 404 })
        return Response.json({ sha, encoding: 'base64', content: bytes.toString('base64') })
      }
      assert.equal(method, 'PUT')
      const body = JSON.parse(options.body)
      assert.equal(body.branch, 'release-ledger')
      if (body.sha !== sha) {
        state.conflicts++
        return new Response(null, { status: 409 })
      }
      state.ledger = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'))
      const event = state.ledger.events.at(-1)
      return reply(event.type, { content: { sha: gitBlobSha(ledgerBytes(state.ledger)) } })
    }
    if (url.host !== 'api.vercel.com') {
      assert.equal(auth, undefined)
      assert.equal(options.credentials, 'omit')
      const file = state.files.get(url.host)?.[path]
      if (!file) return new Response(null, { status: 404 })
      return new Response(file, { headers: { 'Content-Type': path.endsWith('.js') ? 'text/javascript' :
        path.endsWith('.json') ? 'application/json' : 'text/html' } })
    }
    assert.equal(auth, 'Bearer mock-provider')
    assert.equal(url.searchParams.get('teamId'), scope.teamId)
    if (path === '/v6/deployments' && method === 'GET') {
      assert.equal(url.searchParams.get('projectId'), scope.projectId)
      const deployments = [...state.deployments.values()].map(item => ({ uid: item.id, meta: item.meta }))
      if (state.listing) return Response.json(state.listing(url, deployments))
      return Response.json({ deployments, pagination: { count: deployments.length, next: null } })
    }
    if (path === '/v9/projects/prj_mock') {
      assert.equal(url.searchParams.get('rollbackInfo'), 'true')
      return Response.json(project)
    }
    if (path.startsWith('/v4/aliases/')) {
      const alias = path.split('/').at(-1)
      assert.equal(url.searchParams.get('projectId'), scope.projectId)
      return Response.json({ alias, projectId: scope.projectId, deploymentId: aliases[alias] })
    }
    if (path === '/v13/deployments' && method === 'POST') {
      const data = JSON.parse(options.body)
      assert.equal(data.project, scope.projectId)
      assert.equal(url.searchParams.get('forceNew'), '1')
      assert.equal(data.gitSource.sha, heads[data.gitSource.ref])
      const id = 'dpl_mock' + ++state.creates
      const deployment = {
        id, createdAt: Date.now(), url: 'test-' + state.creates + '.vercel.app', ownerId: scope.teamId, projectId: data.project,
        creator: { uid: scope.creatorId }, gitSource: data.gitSource, meta: data.meta, target: data.target ?? null,
        aliasAssigned: false, readyState: 'BUILDING', projectSettings: { framework: 'vite', buildCommand: 'npm run build' },
      }
      state.deployments.set(id, deployment)
      return reply('create', deployment)
    }
    if (path.startsWith('/v13/deployments/') && method === 'GET') {
      assert.equal(url.searchParams.get('withGitRepoInfo'), 'true')
      return Response.json(state.deployments.get(path.split('/').at(-1)))
    }
    assert.equal(method, 'POST')
    state.switches++
    if (path.endsWith('/aliases')) {
      assert.equal(JSON.parse(options.body).alias, scope.devAlias)
      aliases[scope.devAlias] = path.split('/')[3]
      return reply('switch', {})
    }
    assert.match(path, /^\/(v10\/projects\/prj_mock\/promote|v1\/projects\/prj_mock\/rollback)\/dpl_mock\d+$/)
    const toDeploymentId = path.split('/').at(-1)
    const fromDeploymentId = project.targets.production.id
    const type = path.split('/').at(-2)
    if (state.failTraffic) {
      project.lastAliasRequest = { type, fromDeploymentId, toDeploymentId, jobStatus: 'failed', requestedAt: Date.now() }
      return reply('switch', {}, 201)
    }
    project.lastAliasRequest = { type, fromDeploymentId, toDeploymentId, jobStatus: 'succeeded', requestedAt: Date.now() }
    project.targets.production.id = toDeploymentId
    for (const alias of scope.productionAliases) aliases[alias] = toDeploymentId
    Object.assign(state.deployments.get(toDeploymentId), { aliasAssigned: true, readySubstate: 'PROMOTED' })
    return reply('switch', {}, 201)
  }

  const store = makeGitLedger(scope, config.initialVersion, 'mock-writer', request)
  const provider = makeVercelProvider(scope, 'mock-provider', request)
  const coordinator = makeCoordinator(store, provider, request)
  function buildEnv(id) {
    const deployment = state.deployments.get(id)
    return {
      VERCEL_ENV: deployment.target ?? 'preview', VERCEL_GIT_COMMIT_REF: deployment.gitSource.ref,
      VERCEL_GIT_COMMIT_SHA: deployment.gitSource.sha, VERCEL_GIT_PROVIDER: 'github',
      VERCEL_GIT_REPO_OWNER: 'sample', VERCEL_GIT_REPO_SLUG: 'app', VERCEL_GIT_REPO_ID: scope.repoId,
      VERCEL_DEPLOYMENT_ID: id, VERCEL_PROJECT_ID: scope.projectId, PEAK_TEAM_ID: scope.teamId,
      PEAK_RELEASE_POLICY_DIGEST: getLedgerScope(scope).policyDigest,
      PEAK_LEDGER_READ_TOKEN: 'mock-reader',
    }
  }
  async function completeBuild(id) {
    const deployment = state.deployments.get(id)
    const manifest = await resolveBuildVersion(config, buildEnv(id), request)
    deployment.readyState = 'READY'
    if (deployment.target === 'production') deployment.readySubstate = 'STAGED'
    state.files.set(deployment.url, {
      '/version.json': JSON.stringify(manifest),
      '/index.html': `<meta name="peak-release" content="${manifest.binding}"><script type="module" src="/assets/index.js"></script>`,
      '/assets/index.js': 'const label = ' + JSON.stringify(formatVersionLabel(manifest)),
    })
    return manifest
  }

  async function ready(input = source()) {
    const result = await coordinator.stage(input)
    await completeBuild(result.deploymentId)
    await coordinator.checkBuild(input.requestId, input.channel)
    return { ...input, ...result }
  }
  const change = (ticket, operationId, action = 'promote') =>
    coordinator.changeTraffic({ ...ticket, operationId, action })
  return { scope, store, provider, request, state, coordinator, source, buildEnv, completeBuild, ready, change,
    snapshot: () => readSnapshot(store) }
}
