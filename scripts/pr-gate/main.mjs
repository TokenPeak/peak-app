import { sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runGate, statusContext } from './gate.mjs'
import { preflightReviewers, runReviewer } from './review.mjs'

const repoPath = '/repos/TokenPeak/peak-app'

export async function request(path, token, data) {
  if (!token) throw new Error('Missing authorization')
  const response = await fetch('https://api.github.com' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    body: data ? JSON.stringify(data) : undefined,
  })
  if (!response.ok) throw new Error('GitHub request failed')
  const result = await response.json()
  verifyPage(path, result, response.headers.get('link'))
  return result
}

// A short page with a continuation is not a complete list. Never follow supplied
// URLs with the token. Pagination is constructed from the pinned repository path.
export function verifyPage(path, data, links) {
  if (!/\brel\s*=\s*"?next\b/i.test(links ?? '')) return
  if (!Array.isArray(data) || data.length !== 100 ||
      (!path.includes('/statuses?') && !path.includes('/files?'))) {
    throw new Error('Unexpected pagination')
  }
  Object.defineProperty(data, 'hasNextPage', { value: true })
}

// Only the App signs the required commit status. Narrow the installation token to this repo.
async function statusToken(env) {
  if (![env.PEAK_APP_ID, env.PEAK_INSTALLATION_ID, env.GITHUB_REPOSITORY_ID].every(value =>
    /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)))) throw new Error('Invalid App settings')
  const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const payload = encode({ alg: 'RS256', typ: 'JWT' }) + '.' +
    encode({ iat: now - 60, exp: now + 300, iss: env.PEAK_APP_ID })
  const signature = sign('RSA-SHA256', Buffer.from(payload), env.PEAK_APP_PRIVATE_KEY)
  const result = await request('/app/installations/' + env.PEAK_INSTALLATION_ID + '/access_tokens',
    payload + '.' + signature.toString('base64url'), {
      repository_ids: [Number(env.GITHUB_REPOSITORY_ID)], permissions: { statuses: 'write' },
    })
  if (!result.token || result.permissions?.statuses !== 'write') throw new Error('Cannot publish')
  return result.token
}

// A workflow_run delivery cannot exclude a new CI attempt before a merge.
// Keep the real App transport negative-only, including on a clean first pass.
// The verifier will try its normal blocking error write and reject the run.
export function runWorkflowGate({ publish, ...options }) {
  return runGate({
    ...options,
    publish(sha, state, description) {
      if (!['pending', 'failure', 'error'].includes(state)) {
        throw new Error('Merge authorization unavailable')
      }
      return publish(sha, state, description)
    },
  })
}

async function main(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'workflow_run' ||
      env.GITHUB_REPOSITORY !== 'TokenPeak/peak-app' || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_REF_PROTECTED !== 'true' || env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA ||
      env.GITHUB_WORKFLOW_REF !== 'TokenPeak/peak-app/.github/workflows/main-gate.yml@refs/heads/main' ||
      !/^\d+$/.test(env.GITHUB_RUN_ID)) throw new Error('Untrusted execution context')

  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))
  const run = event.workflow_run
  if (event.repository.default_branch !== 'main' || String(event.repository.id) !== env.GITHUB_REPOSITORY_ID ||
      !(event.action === 'requested' ? ['queued', 'requested', 'waiting', 'pending'].includes(run.status)
        : ['in_progress', 'completed'].includes(event.action) && event.action === run.status)) {
    throw new Error('Invalid workflow event')
  }
  await runWorkflowGate({
    run,
    base: env.GITHUB_SHA,
    getPolicyId: () => preflightReviewers(env),
    expectedDigest: env.PEAK_VERIFY_SHA256,
    get: path => request(repoPath + path, env.GITHUB_TOKEN),
    publish: async (sha, state, description) => {
      const token = await statusToken(env)
      const status = await request(repoPath + '/statuses/' + sha, token, {
        context: statusContext, state, description,
        target_url: 'https://github.com/TokenPeak/peak-app/actions/runs/' + env.GITHUB_RUN_ID,
      })
      if (status.context !== statusContext || status.state !== state ||
          !Number.isSafeInteger(status.id) || status.id <= 0) throw new Error('Status not confirmed')
      return status.id
    },
    review: (provider, input) => provider === 'codex'
      ? runReviewer(provider, input, env.PEAK_CODEX_IMAGE, env.CODEX_API_KEY, env.PEAK_CODEX_MODEL)
      : runReviewer(provider, input, env.PEAK_CLAUDE_IMAGE, env.ANTHROPIC_API_KEY, env.PEAK_CLAUDE_MODEL),
    log: message => console.log(message),
  })
}

if (import.meta.main) {
  main(process.env).catch(() => {
    console.error('Main gate did not pass. Merge authorization is disabled in this workflow.')
    process.exitCode = 1
  })
}
