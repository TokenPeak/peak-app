import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { makeCoordinator } from './coordinator.mjs'
import { getGateDigest, getLedgerScope, makeGitLedger } from './git-ledger.mjs'
import { makeLedger, requireId } from './release.mjs'
import { makeVercelProvider } from './vercel.mjs'
import { readVersionConfig, requireCommit } from './version.ts'

// Only a protected, separately enabled workflow may use the provider clients.
// No event payload, token or untrusted command is ever forwarded to a shell.
export async function runReleaseJob(config, env, request = fetch) {
  const scope = JSON.parse(env.PEAK_RELEASE_SCOPE ?? '{}')
  requireCommit(env.GITHUB_WORKFLOW_SHA)
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_SHA !== env.GITHUB_WORKFLOW_SHA ||
      env.GITHUB_REF_PROTECTED !== 'true' || env.PEAK_RELEASE_ENABLED !== 'true' ||
      env.GITHUB_WORKFLOW_REF !== env.GITHUB_REPOSITORY + '/.github/workflows/peak-release.yml@refs/heads/main' ||
      scope.repository !== env.GITHUB_REPOSITORY || scope.repoId !== env.GITHUB_REPOSITORY_ID ||
      !['workflow_dispatch', 'workflow_run'].includes(env.GITHUB_EVENT_NAME)) {
    throw new Error('Expected the protected release workflow and repository')
  }
  const { RELEASE_ACTION: action, RELEASE_CHANNEL: channel } = env
  if (channel !== 'production' && channel !== 'dev') throw new Error('Unexpected release channel')
  if (env.GITHUB_EVENT_NAME === 'workflow_run' && action !== 'stage') throw new Error('Automatic staging only')
  if (!/^[1-9]\d*$/.test(env.GITHUB_RUN_ID)) throw new Error('Invalid workflow run')
  const store = makeGitLedger(scope, config.initialVersion, env.PEAK_LEDGER_TOKEN, request)
  const provider = makeVercelProvider(scope, env.PEAK_VERCEL_TOKEN, request)
  const coordinator = makeCoordinator(store, provider, request)
  if (action === 'audit-queue') {
    return coordinator.auditQueue({ channel, commit: env.RELEASE_COMMIT, runId: env.VERIFY_RUN_ID })
  }
  const requestId = action === 'stage' ? 'build-' + env.GITHUB_RUN_ID : env.RELEASE_REQUEST_ID
  requireId(requestId, 'request ID')

  if (action === 'stage') {
    await coordinator.stage({ channel, requestId, commit: env.RELEASE_COMMIT, runId: env.VERIFY_RUN_ID })
  }
  if (action === 'stage' || action === 'check') {
    for (let poll = 0; poll < 60; poll++) {
      const result = await coordinator.checkBuild(requestId, channel)
      if (result.status === 'ready') return { ...result, requestId }
      await delay(10000)
    }
    throw new Error('Build not confirmed. Use check with the existing request ID.')
  }
  if (action === 'promote' || action === 'rollback') {
    return coordinator.changeTraffic({ channel, action, requestId, operationId: 'traffic-' + env.GITHUB_RUN_ID })
  }
  if (action === 'reconcile') return coordinator.reconcile(channel, env.RELEASE_OPERATION_ID, requestId)
  if (action === 'recover-binding') return coordinator.recoverBinding(channel, requestId)
  if (action === 'cancel-unsent') return coordinator.cancelUnsent(channel, requestId, env.RELEASE_OPERATION_ID || null)
  if (action === 'confirm-failure') return coordinator.resolveFailure(channel, env.RELEASE_OPERATION_ID, requestId)
  throw new Error('Unknown release job')
}

if (import.meta.main) {
  const config = readVersionConfig()
  if (process.argv[2] === 'policy') {
    const commit = process.argv[3]
    requireCommit(commit)
    const entries = execFileSync('git', ['ls-tree', '-r', '-z', commit], { encoding: 'utf8' })
    const tree = entries.split('\0').filter(Boolean).map(entry => {
      const [mode, type, sha] = entry.slice(0, entry.indexOf('\t')).split(' ')
      return { mode, type, sha, path: entry.slice(entry.indexOf('\t') + 1) }
    })
    console.log(getGateDigest(tree))
  } else if (process.argv[2] === 'seed') {
    const scope = getLedgerScope(JSON.parse(process.env.PEAK_RELEASE_SCOPE ?? '{}'))
    const baseline = JSON.parse(process.env.PEAK_RELEASE_BASELINE ?? '{}')
    console.log(JSON.stringify(makeLedger(config.initialVersion, scope, baseline)))
  } else if (process.argv.length === 2) {
    console.log(JSON.stringify(await runReleaseJob(config, process.env)))
  } else throw new Error('No raw ledger commands are supported')
}
