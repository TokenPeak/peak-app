const apiOrigin = 'https://api.vercel.com'
const identifier = /^[A-Za-z0-9_-]{1,180}$/
const hostname = /^(?=.{1,253}$)(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/
const commitPattern = /^[a-f0-9]{40}$/
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-dev\.[1-9]\d*)?$/

function requireValue(value, name, pattern = identifier) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('Invalid ' + name)
  return value
}

function parseRepository(value) {
  const [owner, repo, extra] = String(value).split('/')
  if (extra !== undefined || !repo || !identifier.test(owner) || !/^[\w.-]+$/.test(repo)) throw new Error('Invalid repository')
  return { owner, repo }
}

function normalizeScope(input) {
  const aliases = input?.productionAliases
  if (!Array.isArray(aliases) || aliases.length === 0 || new Set(aliases).size !== aliases.length ||
      aliases.includes(input.devAlias)) {
    throw new Error('Production aliases must be a non-empty unique list')
  }
  return {
    teamId: requireValue(input.teamId, 'team ID'),
    projectId: requireValue(input.projectId, 'project ID'),
    projectName: requireValue(input.projectName, 'project name'),
    creatorId: requireValue(input.creatorId, 'creator ID'),
    repository: parseRepository(input.repository),
    repoId: requireValue(input.repoId, 'repository ID'),
    productionAliases: aliases.map(alias => requireValue(alias, 'production alias', hostname)),
    devAlias: requireValue(input.devAlias, 'dev alias', hostname),
  }
}

function normalizeTicket(input, needsDeployment = true) {
  if (input?.channel !== 'production' && input?.channel !== 'dev') throw new Error('Invalid release channel')
  const ticket = {
    channel: input.channel,
    commit: requireValue(input.commit, 'source commit', commitPattern),
    version: requireValue(input.version, 'release version', versionPattern),
    requestId: requireValue(input.requestId, 'release request ID'),
    ledgerBlobSha: requireValue(input.ledgerBlobSha, 'ledger blob SHA', commitPattern),
  }
  if (ticket.channel === 'dev' && !/-dev\.[1-9]\d*$/.test(ticket.version)) {
    throw new Error('Dev releases require a dev version')
  }
  if (ticket.channel === 'production' && ticket.version.includes('-')) {
    throw new Error('Production releases require a production version')
  }
  if (needsDeployment) ticket.deploymentId = requireValue(input.deploymentId, 'deployment ID', /^dpl_[a-zA-Z0-9]+$/)
  return ticket
}

function addTeam(path, teamId) {
  const url = new URL(path, apiOrigin)
  url.searchParams.set('teamId', teamId)
  return url.href
}

function getReleaseMeta(ticket) {
  return {
    peakRequest: ticket.requestId,
    peakVersion: ticket.version,
    peakLedger: ticket.ledgerBlobSha,
    peakChannel: ticket.channel,
  }
}

function matchesObject(actual, expected) {
  return Object.entries(expected).every(([key, value]) => actual?.[key] === value)
}

export function makeVercelProvider(scopeInput, token, request = fetch) {
  const scope = normalizeScope(scopeInput)
  if (typeof token !== 'string' || token.length < 1) throw new Error('Missing Vercel authorization')
  const headers = { Accept: 'application/json', Authorization: 'Bearer ' + token }

  async function call(path, options = {}, expected = [200]) {
    const response = await request(addTeam(path, scope.teamId), {
      ...options,
      headers: { ...headers, ...options.headers },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (!expected.includes(response.status)) throw new Error('Vercel request failed (' + response.status + ')')
    if (options.method === 'POST' && !path.startsWith('/v13/deployments?')) return
    const body = await response.json()
    if (!body || typeof body !== 'object') throw new Error('Vercel returned an invalid response')
    return body
  }

  async function getProject() {
    const project = await call('/v9/projects/' + encodeURIComponent(scope.projectId) + '?rollbackInfo=true')
    const link = project.link
    if (project.id !== scope.projectId || project.name !== scope.projectName || project.accountId !== scope.teamId ||
        project.autoAssignCustomDomains !== false || project.rollingRelease != null ||
        (project.lastAliasRequest != null && project.lastAliasRequest.jobStatus !== 'succeeded') ||
        link?.type !== 'github' || link.org !== scope.repository.owner || link.repo !== scope.repository.repo ||
        String(link.repoId) !== scope.repoId || link.productionBranch !== 'main') {
      throw new Error('Vercel project identity or release controls do not match the trusted scope')
    }
    return project
  }

  async function getAliasDeployment(alias) {
    const path = '/v4/aliases/' + encodeURIComponent(alias) + '?projectId=' + encodeURIComponent(scope.projectId)
    const result = await call(path)
    if (result.alias !== alias || result.projectId !== scope.projectId || result.redirect || result.deletedAt ||
        !/^dpl_[a-zA-Z0-9]+$/.test(result.deploymentId) ||
        (result.deployment && result.deployment.id !== result.deploymentId)) {
      throw new Error('Vercel alias does not match the trusted project')
    }
    return result.deploymentId
  }

  async function traffic(channel) {
    if (channel !== 'production' && channel !== 'dev') throw new Error('Invalid release channel')
    const project = await getProject()
    const aliases = channel === 'production' ? scope.productionAliases : [scope.devAlias]
    const deploymentIds = await Promise.all(aliases.map(getAliasDeployment))
    const [deploymentId] = deploymentIds
    if (!deploymentId || deploymentIds.some(candidate => candidate !== deploymentId)) {
      throw new Error('Configured aliases do not resolve to one deployment')
    }
    const target = project.targets?.production?.id
    if (channel === 'production' && target !== deploymentId) {
      throw new Error('Production target and aliases disagree')
    }
    return deploymentId
  }

  async function create(ticketInput) {
    const ticket = normalizeTicket(ticketInput, false)
    await getProject()
    const ref = ticket.channel === 'production' ? 'main' : 'dev'
    const body = {
      name: scope.projectName,
      project: scope.projectId,
      gitSource: { type: 'github', repoId: scope.repoId, ref, sha: ticket.commit },
      meta: getReleaseMeta(ticket),
      ...(ticket.channel === 'production' ? { target: 'production' } : {}),
    }
    const deployment = await call('/v13/deployments?forceNew=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!/^dpl_[a-zA-Z0-9]+$/.test(deployment.id) || deployment.projectId !== scope.projectId ||
        deployment.creator?.uid !== scope.creatorId || deployment.aliasAssigned !== false ||
        deployment.errorCode != null || deployment.errorMessage != null) {
      throw new Error('Created deployment does not match the trusted request')
    }
    return deployment.id
  }

  async function inspect(ticketInput) {
    const ticket = normalizeTicket(ticketInput)
    const path = '/v13/deployments/' + encodeURIComponent(ticket.deploymentId) + '?withGitRepoInfo=true'
    const deployment = await call(path)
    const expectedTarget = ticket.channel === 'production' ? 'production' : null
    const ref = ticket.channel === 'production' ? 'main' : 'dev'
    if (deployment.id !== ticket.deploymentId || deployment.projectId !== scope.projectId ||
        deployment.ownerId !== scope.teamId || deployment.creator?.uid !== scope.creatorId ||
        deployment.gitSource?.type !== 'github' || String(deployment.gitSource.repoId) !== scope.repoId ||
        deployment.gitSource.ref !== ref || deployment.gitSource.sha !== ticket.commit ||
        !matchesObject(deployment.meta, getReleaseMeta(ticket)) || deployment.customEnvironmentId ||
        deployment.projectSettings?.buildCommand !== 'npm run build' ||
        deployment.projectSettings.framework !== 'vite' || deployment.projectSettings.rootDirectory ||
        deployment.projectSettings.commandForIgnoringBuildStep ||
        deployment.aliasError || deployment.deleted || deployment.readySubstate === 'ROLLING' ||
        (deployment.readyState === 'READY' && (deployment.errorCode || deployment.errorMessage ||
          ((deployment.checksState != null || deployment.checksConclusion != null) &&
           (deployment.checksState !== 'completed' || deployment.checksConclusion !== 'succeeded')))) ||
        deployment.target !== expectedTarget || typeof deployment.aliasAssigned !== 'boolean' ||
        !['QUEUED', 'INITIALIZING', 'BUILDING', 'READY', 'ERROR', 'CANCELED'].includes(deployment.readyState) ||
        !/^[a-z0-9-]+\.vercel\.app$/.test(deployment.url)) {
      throw new Error('Deployment identity, source, version or target does not match the release ticket')
    }
    return deployment
  }

  async function switchTraffic(action, ticketInput, previous, recheck) {
    const ticket = normalizeTicket(ticketInput)
    const deployment = await inspect(ticket)
    if (deployment.readyState !== 'READY' || (action === 'promote' && ticket.channel === 'production' &&
        (deployment.aliasAssigned !== false || deployment.readySubstate !== 'STAGED'))) {
      throw new Error('Deployment is not ready and staged without traffic')
    }
    if (await traffic(ticket.channel) !== previous) throw new Error('Traffic drift before dispatch')
    await recheck()
    if (ticket.channel === 'dev') {
      if (action !== 'promote') throw new Error('Dev releases can only assign the configured dev alias')
      await call('/v2/deployments/' + encodeURIComponent(ticket.deploymentId) + '/aliases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alias: scope.devAlias }),
      })
      return
    }
    if (action === 'promote') {
      await call('/v10/projects/' + encodeURIComponent(scope.projectId) + '/promote/' +
        encodeURIComponent(ticket.deploymentId), { method: 'POST' }, [201, 202])
      return
    }
    if (action === 'rollback') {
      await call('/v1/projects/' + encodeURIComponent(scope.projectId) + '/rollback/' +
        encodeURIComponent(ticket.deploymentId), { method: 'POST' }, [201])
      return
    }
    throw new Error('Invalid traffic action')
  }

  async function assertServed(action, ticketInput, previousDeploymentId, claimedAt) {
    const ticket = normalizeTicket(ticketInput)
    if (ticket.channel === 'production' && !Number.isSafeInteger(claimedAt)) {
      throw new Error('Production reconciliation requires a claim timestamp')
    }
    const deployment = await inspect(ticket)
    if (deployment.readyState !== 'READY' || await traffic(ticket.channel) !== ticket.deploymentId) {
      throw new Error('Traffic does not serve the intended deployment')
    }
    if (ticket.channel === 'production') {
      if (!deployment.aliasAssigned || deployment.readySubstate !== 'PROMOTED') {
        throw new Error('Production deployment is not marked promoted')
      }
      const operation = (await getProject()).lastAliasRequest
      if (operation?.type !== action || operation.fromDeploymentId !== previousDeploymentId ||
          operation.toDeploymentId !== ticket.deploymentId || operation.jobStatus !== 'succeeded' ||
          !Number.isSafeInteger(operation.requestedAt) || operation.requestedAt < claimedAt) {
        throw new Error('Vercel traffic operation is not confirmed')
      }
    }
    return ticket.deploymentId
  }

  return { traffic, create, inspect, switchTraffic, assertServed }
}
