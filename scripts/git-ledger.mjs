import { createHash } from 'node:crypto'
import { gitBlobSha, ledgerBytes } from './release.mjs'
import { parseVersion, requireCommit } from './version.ts'
import { verifyReleaseEvidence } from './release-evidence.mjs'
import { classifyChange, hasShippedChange } from './release-impact.mjs'

const branch = 'release-ledger'

// Pin the reviewed gate independently of the candidate branch and its run status.
export function getGateDigest(tree) {
  const inputs = []
  for (const { path, mode, sha, type } of tree) {
    if (type === 'tree' || !/^(?:\.github\/workflows\/|scripts\/|tests\/|(?:package(?:-lock)?\.json|release\.config\.json|vercel\.(?:json|ts)|vite\.config\..+|tsconfig.*\.json|eslint\.config\..+|\.npmrc|\.vercelignore)$)/.test(path)) continue
    if (type !== 'blob' || !['100644', '100755'].includes(mode)) throw new Error('Non-file verification input')
    requireCommit(sha)
    inputs.push([path, mode, sha])
  }
  for (const required of ['.github/workflows/verify.yml', 'package.json', 'vercel.json', 'vite.config.ts', 'release.config.json']) {
    if (!inputs.some(([path]) => path === required)) throw new Error('Missing gate input: ' + required)
  }
  inputs.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex')
}

function getSourceScope({ teamId, projectId, repository, repoId, policyDigest }) {
  if (!/^team_[a-zA-Z0-9]+$/.test(teamId) || !/^prj_[a-zA-Z0-9]+$/.test(projectId) ||
      !/^[\w-]+\/[\w.-]+$/.test(repository) || /\/\.{1,2}$/.test(repository) ||
      !/^[0-9a-f]{64}$/.test(policyDigest) ||
      typeof repoId !== 'string' || !/^[1-9]\d*$/.test(repoId)) throw new Error('Invalid release scope')
  return { teamId, projectId, repository, repoId, policyDigest }
}

// Pin release policy without copying the list of production hosts into build inputs.
export function getLedgerScope(scope) {
  const { workflowId, gateDigest, creatorId, projectName, devAlias, productionAliases } = scope
  if (typeof workflowId !== 'string' || !/^[1-9]\d*$/.test(workflowId) || !/^[0-9a-f]{64}$/.test(gateDigest) ||
      !creatorId || !projectName || !devAlias || !Array.isArray(productionAliases) || !productionAliases.length ||
      new Set([...productionAliases, devAlias]).size !== productionAliases.length + 1) {
    throw new Error('Invalid ledger policy')
  }
  const { mainGateWorkflowId, gateAppBotId, verifySha256, mainGateSha256 } = scope
  if (![mainGateWorkflowId, gateAppBotId].every(value => typeof value === 'string' && /^[1-9]\d*$/.test(value)) ||
      ![verifySha256, mainGateSha256].every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))) {
    throw new Error('Missing approved PR evidence policy')
  }
  const policy = [workflowId, gateDigest, creatorId, projectName, devAlias, [...productionAliases].sort(),
    mainGateWorkflowId, gateAppBotId, verifySha256, mainGateSha256]
  const policyDigest = createHash('sha256').update(JSON.stringify(policy)).digest('hex')
  return getSourceScope({ ...scope, policyDigest })
}

function makeGitApi(repository, token, request) {
  if (!token) throw new Error('Missing Git ledger authorization')
  return async (path, body) => {
    const response = await request(`https://api.github.com/repos/${repository}/${path}`, {
      method: body ? 'PUT' : 'GET',
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    })
    if (body && response.status === 409) return null
    if (response.status !== 200) throw new Error(`Git request failed (${response.status}). Do not reset the ledger.`)
    const data = await response.json()
    const links = response.headers.get('link') ?? ''
    // The post-dispatch compare reads only the ancestry summary. Its list
    // of individual commits may span pages and is never used as evidence.
    const summaryOnly = /^compare\/[a-f0-9]{40}\.\.\.[a-f0-9]{40}\?per_page=1$/.test(path)
    if (!summaryOnly && /\brel\s*=\s*(?:"[^"]*\bnext\b|next\b)/i.test(links)) {
      if (!/^commits\/[a-f0-9]{40}\/statuses\?/.test(path) || !Array.isArray(data) || data.length !== 100) {
        throw new Error('Unexpected evidence pagination')
      }
      Object.defineProperty(data, 'hasNextPage', { value: true })
    }
    return data
  }
}

// A build has only this GET interface. No implicit seed or fallback to an empty branch.
export function makeLedgerReader(scope, initialVersion, token, request = fetch) {
  parseVersion(initialVersion)
  const identity = getSourceScope(scope)
  const git = makeGitApi(identity.repository, token, request)
  return {
    initialVersion, scope: identity,
    async read() {
      const { sha, content, encoding } = await git('contents/releases.json?ref=' + branch)
      requireCommit(sha)
      if (encoding !== 'base64' || !content) throw new Error('Expected a non-empty Git ledger file')
      const bytes = Buffer.from(content, 'base64')
      if (gitBlobSha(bytes) !== sha) throw new Error('Invalid Git blob hash')
      return { ledger: JSON.parse(bytes.toString('utf8')), revision: sha }
    },
  }
}

export function makeGitLedger(scope, initialVersion, token, request = fetch) {
  const reader = makeLedgerReader(getLedgerScope(scope), initialVersion, token, request)
  const git = makeGitApi(reader.scope.repository, token, request)
  const trees = new Map()

  async function readTree(commit) {
    requireCommit(commit)
    if (trees.has(commit)) return trees.get(commit)
    const source = await git('git/commits/' + commit)
    requireCommit(source.tree?.sha)
    const result = await git(`git/trees/${source.tree.sha}?recursive=1`)
    if (source.sha !== commit || result.sha !== source.tree.sha || result.truncated !== false) {
      throw new Error('Incomplete source tree')
    }
    trees.set(commit, result.tree)
    return result.tree
  }

  async function readChangelog(commit) {
    const entry = (await readTree(commit)).find(item => item.path === 'CHANGELOG.md')
    if (entry?.type !== 'blob' || entry.mode !== '100644') throw new Error('Missing changelog')
    const blob = await git('git/blobs/' + entry.sha)
    const bytes = Buffer.from(blob.content ?? '', 'base64')
    if (blob.encoding !== 'base64' || gitBlobSha(bytes) !== entry.sha) throw new Error('Invalid changelog blob')
    return bytes.toString('utf8')
  }

  async function hasPublishedChange(base, commit) {
    return hasShippedChange(await readTree(base), await readTree(commit))
  }

  // Derived only from two immutable commits. Never from a label, commit subject or caller.
  async function classify(base, commit) {
    if (base === null) return 'initial'
    if (!await hasPublishedChange(base, commit)) return 'none'
    return classifyChange(await readChangelog(base), await readChangelog(commit), initialVersion)
  }

  async function readHead(channel) {
    const ref = channel === 'production' ? 'main' : 'dev'
    const head = await git('git/ref/heads/' + ref)
    if (head.ref !== 'refs/heads/' + ref || head.object?.type !== 'commit') throw new Error('Unconfirmed branch head')
    requireCommit(head.object.sha)
    return head.object.sha
  }

  async function verifySource(ticket, { afterDispatch = false } = {}) {
    const { commit, channel, runId } = ticket
    requireCommit(commit)
    if (!/^[1-9]\d*$/.test(runId)) throw new Error('Invalid verification run ID')
    const ref = channel === 'production' ? 'main' : 'dev'
    if (getGateDigest(await readTree(commit)) !== scope.gateDigest) {
      throw new Error('Unapproved verification or build inputs')
    }
    const run = await git('actions/runs/' + runId)
    if (String(run.id) !== runId || String(run.workflow_id) !== scope.workflowId ||
        String(run.repository?.id) !== scope.repoId || String(run.head_repository?.id) !== scope.repoId ||
        run.event !== 'push' || run.head_branch !== ref || run.head_sha !== commit ||
        run.status !== 'completed' || run.conclusion !== 'success') {
      throw new Error('Expected a successful trusted verification run for the exact source')
    }
    const evidenceDigest = await verifyReleaseEvidence(git, scope, ticket, run)
    if (ticket.evidenceDigest && ticket.evidenceDigest !== evidenceDigest) throw new Error('Release evidence changed')
    const observedHead = await readHead(channel)
    if (observedHead !== commit) {
      if (!afterDispatch) throw new Error('Source no longer matches the branch head')
      // This is observation only. Never authorize dispatch against an ancestor.
      const comparison = await git('compare/' + commit + '...' + observedHead + '?per_page=1')
      if (comparison.status !== 'ahead' || comparison.merge_base_commit?.sha !== commit ||
          comparison.base_commit?.sha !== commit || comparison.behind_by !== 0 ||
          !Number.isSafeInteger(comparison.ahead_by) || comparison.ahead_by < 1 ||
          await readHead(channel) !== observedHead) {
        throw new Error('Cannot prove a stable fast-forward after dispatch')
      }
    }
    return { evidenceDigest, observedHead }
  }

  return {
    ...reader, verifySource, classify, hasPublishedChange,
    async compareAndSwap(revision, ledger) {
      requireCommit(revision)
      const bytes = ledgerBytes(ledger)
      if (bytes.length > 1024 * 1024) throw new Error('Archive the Git ledger before it exceeds 1 MiB')
      const event = ledger.events.at(-1)
      if (event.type === 'reserve') {
        await verifySource(event)
        const replaced = ledger.events.find(item => item.type === 'reserve' && item.requestId === event.replaces)
        if (await classify(event.baseCommit, event.commit) !== event.impact ||
            (event.replaces !== null && (!replaced || await hasPublishedChange(replaced.commit, event.commit)))) {
          throw new Error('Release classification does not match the source')
        }
      }
      const result = await git('contents/releases.json', {
        branch, sha: revision, content: bytes.toString('base64'),
        message: `chore(release): record ${event.type} in version ledger`,
      })
      if (result === null) return null
      requireCommit(result.content?.sha)
      return result.content.sha
    },
  }
}
