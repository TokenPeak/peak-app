import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { runReleaseJob } from '../../scripts/release-job.mjs'
import { config, firstCommit, secondCommit, thirdCommit, makeFixture } from '../helpers/release-fixture.mjs'

// Run separately from npm test: a release build must never recursively start another build.
test('trusted workflow -> mock Git/Vercel -> real Vite artifacts -> traffic verification and rollback', async context => {
  const root = process.cwd()
  const fixture = makeFixture()
  const { state } = fixture
  mkdirSync(join(root, 'dist'), { recursive: true })
  const scratch = mkdtempSync(join(root, 'dist', 'offline-release-'))
  const originalEnv = process.env
  context.after(() => {
    process.env = originalEnv
    process.chdir(root)
    rmSync(scratch, { recursive: true })
  })
  process.chdir(scratch)
  writeFileSync('release.config.json', JSON.stringify(config))
  context.mock.method(globalThis, 'fetch', fixture.request)

  const job = {
    GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main', GITHUB_REF_PROTECTED: 'true',
    GITHUB_SHA: thirdCommit, GITHUB_WORKFLOW_SHA: thirdCommit, GITHUB_REPOSITORY: fixture.scope.repository,
    GITHUB_WORKFLOW_REF: 'sample/app/.github/workflows/peak-release.yml@refs/heads/main',
    GITHUB_REPOSITORY_ID: '12', PEAK_RELEASE_SCOPE: JSON.stringify(fixture.scope), PEAK_RELEASE_ENABLED: 'true',
    PEAK_LEDGER_TOKEN: 'mock-writer', PEAK_VERCEL_TOKEN: 'mock-provider',
  }
  let runNumber = 100
  const runJob = (action, channel, fields) => runReleaseJob(config, {
    ...job, GITHUB_EVENT_NAME: action === 'stage' ? 'workflow_run' : 'workflow_dispatch',
    GITHUB_RUN_ID: String(++runNumber), RELEASE_CHANNEL: channel, RELEASE_ACTION: action, ...fields,
  }, request)

  async function request(url, options) {
    const response = await fixture.request(url, options)
    const event = state.ledger.events.at(-1)
    // Simulate the hosted builder after its exact deployment ID has been bound.
    if (options.method === 'PUT' && event?.type === 'bind' && response.ok) {
      const deployment = state.deployments.get(event.deploymentId)
      process.env = { ...fixture.buildEnv(deployment.id), VITE_TON_NETWORK: event.channel === 'dev' ? 'testnet' : 'mainnet' }
      const result = await build({
        root, configFile: join(root, 'vite.config.ts'), configLoader: 'native', envDir: false,
        logLevel: 'silent', build: { write: false },
      })
      const files = {}
      for (const item of result.output) {
        files['/' + item.fileName] = item.type === 'chunk' ? item.code : Buffer.from(item.source).toString()
      }
      state.files.set(deployment.url, files)
      deployment.readyState = 'READY'
      if (deployment.target === 'production') deployment.readySubstate = 'STAGED'
    }
    return response
  }

  async function stage(commit, channel = 'production') {
    const input = fixture.source(commit, channel)
    const result = await runJob('stage', channel, { RELEASE_COMMIT: commit, VERIFY_RUN_ID: input.runId })
    const deployment = state.deployments.get(result.deploymentId)
    const files = state.files.get(deployment.url)
    const manifest = JSON.parse(files['/version.json'])
    assert.equal(manifest.commit, commit)
    assert.equal(manifest.version, result.version)
    assert.equal(manifest.channel, channel)
    assert.ok(files['/index.html'].includes(manifest.binding))
    assert.doesNotMatch(Object.values(files).join(''), /mock-reader|mock-writer|mock-provider/)
    return result
  }

  const dev = await stage(firstCommit, 'dev')
  assert.equal(dev.version, '2.4.8-dev.1')
  await runJob('promote', 'dev', { RELEASE_REQUEST_ID: dev.requestId })
  const first = await stage(firstCommit)
  assert.equal(first.version, '2.4.8')
  await runJob('promote', 'production', { RELEASE_REQUEST_ID: first.requestId })
  state.heads.main = secondCommit
  const second = await stage(secondCommit)
  await runJob('promote', 'production', { RELEASE_REQUEST_ID: second.requestId })
  const restored = await runJob('rollback', 'production', { RELEASE_REQUEST_ID: first.requestId })
  assert.equal(restored.version, first.version)
  assert.equal(restored.deploymentId, first.deploymentId)
  assert.equal(state.creates, 3)
  assert.equal(state.switches, 4)
})
