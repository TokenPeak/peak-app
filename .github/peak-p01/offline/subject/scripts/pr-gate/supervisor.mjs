// Offline only. No module path, callback, program, environment or response
// can be supplied by a caller. Only this exact inert fixture can be launched.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { assess, deferExecution } from './review.mjs'
import { failure } from './diagnostics.mjs'
import { isGateRun } from './gate.mjs'

const fixture = new URL('../../tests/isolated-producer.mjs', import.meta.url)
const fixtureDigest = 'c42391474abe1b616d1e8ec679673a6ab72e3e8d0c9323fa3fb56ad97e479cce'
const modes = new Set(['clean', 'split', 'locked', 'proxy', 'deep', 'detached', 'crash',
  'nonzero', 'killed', 'timeout', 'stderr', 'late-stderr', 'empty', 'no-body',
  'truncated-header', 'truncated', 'wrong-length', 'extra-frame', 'wrong-binding',
  'wrong-version', 'oversize', 'bad-utf8', 'malformed', 'extra-body', 'wrong-result'])
const sides = ['codex', 'claude']
const drains = new WeakMap()
const hash = bytes => createHash('sha256').update(bytes).digest()
const image = provider => 'offline.invalid/' + provider + '@sha256:' + (provider === 'codex' ? 'a' : 'b').repeat(64)

function decode(bytes, binding, expected, limit) {
  if (bytes.length <= 40 || bytes.length > limit + 40 ||
      !bytes.subarray(0, 4).equals(Buffer.from('PRV1')) ||
      !bytes.subarray(4, 36).equals(binding) || bytes.readUInt32BE(36) !== bytes.length - 40) {
    throw failure('response')
  }
  const body = bytes.subarray(40)
  const stdout = body.toString('utf8')
  if (!isUtf8(body) || !Buffer.from(stdout).equals(body) || stdout.includes('\0') ||
      stdout.trim() !== stdout) throw failure('response')
  const record = { stdout, code: 0, timedOut: false, signal: null, stderr: '' }
  const { provider, kind } = expected
  if (kind === 'review') assess(provider, record, expected)
  else if (stdout !== (kind === 'pull' ? image(provider) : provider + ' 0.0.0')) throw failure('response')
  return record
}

function reaped(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error.code === 'ESRCH'
  }
}

// Even when the outer deadline wins, do not report a settled operation until
// the child has closed. An unconfirmed cleanup cannot produce a pass.
export function drain(notification) {
  return drains.get(notification)
}

function supervise(expected, mode, records, wait, release) {
  const { kind, provider } = expected
  const ticket = deferExecution(kind)
  const done = Promise.withResolvers()
  drains.set(ticket.promise, done.promise)
  const info = { kind, provider, mode, events: [], bytes: 0, stderr: 0, delivered: false }
  records.push(info)
  const limit = kind === 'review' ? 512000 : 16384
  const input = Buffer.from(JSON.stringify({ ...expected, mode, nonce: randomBytes(32).toString('hex') }))
  const binding = hash(input)
  let child
  try {
    const bytes = readFileSync(fixture)
    if (!isUtf8(bytes) || hash(bytes).toString('hex') !== fixtureDigest) throw failure('withheld')
    // Execute the checked bytes, never reopen a checked path for execution.
    child = spawn(process.execPath, ['--permission', '--no-addons', '--max-old-space-size=48',
      '--disallow-code-generation-from-strings', '--unhandled-rejections=strict',
      '--input-type=module', '--eval', bytes.toString('utf8')], {
      cwd: fileURLToPath(new URL('.', fixture)), env: {}, stdio: ['pipe', 'pipe', 'pipe'],
    })
  } catch {
    info.reason = 'launch'
    ticket.reject()
    done.resolve()
    release?.()
    return ticket.promise
  }
  info.pid = child.pid
  const chunks = []
  function fail(reason) {
    info.reason ??= reason
    chunks.length = 0
  }
  function terminate(reason) {
    fail(reason)
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      try { if (!child.kill('SIGKILL')) info.killFailed = true } catch { info.killFailed = true }
    }
  }
  const timer = setTimeout(() => terminate('deadline'), mode === 'timeout' ? 1500 : 10000)
  child.on('error', () => fail('process'))
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    stream.on('error', () => terminate('stream'))
  }
  function observe(event, complete) {
    if (!complete || info.events.includes(event)) fail('lifecycle')
    else info.events.push(event)
  }
  child.stdin.on('finish', () => observe('finish', child.stdin.writableFinished))
  child.stdout.on('end', () => observe('stdout', child.stdout.readableEnded))
  child.stderr.on('end', () => observe('stderr', child.stderr.readableEnded))
  child.on('exit', (code, signal) => {
    observe('exit', code === child.exitCode && signal === child.signalCode)
    info.exit = code
    info.signal = signal
  })
  child.stdout.on('data', bytes => {
    info.bytes += bytes.length
    if (info.bytes > limit + 40) terminate('oversize')
    else if (!info.reason) chunks.push(bytes)
  })
  child.stderr.on('data', bytes => {
    info.stderr += bytes.length
    if (info.stderr) fail('stderr')
    if (info.stderr > limit) terminate('stderr-limit')
  })
  child.once('close', (code, signal) => {
    clearTimeout(timer)
    info.events.push('close')
    info.order = records.filter(r => r.order).length + 1
    info.reaped = reaped(info.pid)
    info.openPeers = records.filter(r => r !== info && r.pid && !r.order).length
    try {
      if (!info.reaped || info.events.length !== 5 || !child.stdin.writableFinished ||
          !child.stdout.readableEnded || !child.stderr.readableEnded || child.killed ||
          info.exit !== 0 || info.signal !== null || code !== info.exit || signal !== info.signal) fail('lifecycle')
      if (!info.reason) {
        const record = decode(Buffer.concat(chunks), binding, expected, limit)
        info.delivered = ticket.finish(record)
        if (!info.delivered) fail('delivery')
      }
    } catch {
      fail('protocol')
    } finally {
      chunks.length = 0
      if (!info.delivered) ticket.reject()
      done.resolve()
      release?.()
    }
  })
  function send() {
    try { child.stdin.end(input) } catch { terminate('stdin') }
  }
  if (wait) wait.then(send, () => terminate('peer'))
  else send()
  return ticket.promise
}

// Test plan positions are primitive selectors. The peer latch controls EOF
// by lifecycle events, never by a sleep. No patch, finding, key or log goes
// to the worker. A simulation can write only to this private in-memory sink.
export function makePlan(mode, stage, target, first, interruption) {
  if (!['clean', 'veto', 'p1', 'nonzero'].includes(mode) ||
      !['none', 'declined', 'unknown', 'receipt-lost', 'confirmation-offline', 'consumer-offline',
        'platform-unavailable', 'pending-offline'].includes(interruption)) {
    throw failure('withheld')
  }
  const reviewKeys = []
  let decision = null
  let acknowledgement = null
  // Observation data only. No functions, receipts or release tokens leave the plan.
  const audit = { authority: 'none', publisher: 'unconfirmed', consumer: 'blocked',
    platform: interruption === 'platform-unavailable' ? 'unavailable' : 'simulated',
    receipt: 'absent', finalCheck: 'not-run', finalEvidence: null,
    attempts: 0, binding: null, phases: [] }
  function note(step) {
    audit.phases.push({ step, authority: audit.authority, publisher: audit.publisher,
      consumer: audit.consumer, latest: statuses[0]?.state ?? null,
      receipt: audit.receipt, finalCheck: audit.finalCheck })
  }
  if (![0, 1, 2, 3].includes(stage) ||
      !(modes.has(mode) || (stage !== 0 && ['veto', 'coverage', 'p1'].includes(mode))) ||
      (stage === 0 ? ![1, 2, 3, 4].includes(target) : !sides.includes(target)) ||
      (first !== undefined && (!stage || !sides.includes(first)))) throw failure('withheld')
  const records = []
  let statuses = []
  let pendingMerge
  const latch = Promise.withResolvers()
  let probes = 0
  let selected = false
  let scope
  function execute(_, args) {
    if (!isGateRun(scope)) throw failure('withheld')
    const index = ++probes
    const provider = sides[Math.floor((index - 1) / 2)]
    const kind = index % 2 ? 'pull' : 'probe'
    if (!provider || !args.includes(image(provider)) ||
        (kind === 'pull' ? args[0] !== 'pull' : args.at(-2) !== provider)) throw failure('configuration')
    if (stage === 0 && index === target) selected = true
    return supervise({ provider, kind }, stage === 0 && index === target ? mode : 'clean', records)
  }
  function review(provider, request) {
    if (!isGateRun(scope)) throw failure('withheld')
    const { phase, id, first: start, count, data } = request
    const n = phase === 'cross-batch' ? 3 : start === 1 ? 1 : 2
    if (!sides.includes(provider) || !Number.isSafeInteger(start) || start < 1 ||
        !Number.isSafeInteger(count) || count < 1 || start + count > 301 ||
        typeof data !== 'string' || hash(provider + '\n' + data).toString('hex') !== id) throw failure('response')
    if (n === stage && provider === target) selected = true
    reviewKeys.push(Object.freeze({ provider, phase, id, first: start, count }))
    const order = n === stage && first
    return supervise({ provider, kind: 'review', id, first: start, count },
      n === stage && provider === target ? mode : 'clean', records,
      order && first !== provider ? latch.promise : undefined,
      order && first === provider ? latch.resolve : undefined)
  }
  function makeStatus(state) {
    return { id: 41 + statuses.length, state, context: 'Peak / Main Gate', creator: { type: 'Bot', id: 7 },
      closed: records.filter(r => r.reaped).length }
  }
  function publish(merge, state) {
    if (state === 'pending' && interruption === 'pending-offline') throw failure('process')
    if (!isGateRun(scope) || !['pending', 'failure', 'error'].includes(state)) throw failure('withheld')
    if (state !== 'pending' && records.some(r => r.pid && !r.reaped)) throw failure('process')
    if (state === 'pending') pendingMerge = merge
    statuses = [makeStatus(state), ...statuses]
    return statuses[0].id
  }
  // Neither snapshot() nor the evidence reader sees the proposed history.
  // Every public write replaces the array, so identity also checks the generation.
  function stageApproval(merge, pendingId, manifest, writer) {
    if (interruption === 'platform-unavailable') return null
    const { version, id: manifestId } = manifest
    if (audit.binding || !Object.isFrozen(manifest) || version.merge !== merge ||
        version.pendingId !== pendingId || writer !== statuses[0]?.creator.id ||
        !reviewKeys.length || reviewKeys.length % 2 || reviewKeys.length !== records.length - 4 ||
        reviewKeys.some((k, i) => k.provider !== sides[i % 2] ||
          records[i + 4].provider !== k.provider || records[i + 4].kind !== 'review')) throw failure('withheld')
    const operation = randomBytes(16).toString('hex')
    const bindingData = { operation, manifestId, version, writer, reviews: reviewKeys.slice() }
    const binding = hash(JSON.stringify(bindingData)).toString('hex')
    audit.binding = { ...bindingData, digest: binding }
    if (!isGateRun(scope) || merge !== pendingMerge ||
        statuses[0]?.state !== 'pending' || statuses[0].id !== pendingId) throw failure('withheld')
    const prior = statuses
    const next = [makeStatus('success'), ...prior]
    function commit() {
      if (!isGateRun(scope)) throw failure('withheld')
      const approval = scope.approval
      scope.approval = null
      if (audit.attempts || approval?.publish !== publish || approval.commit !== commit ||
          approval.approvedVersion !== manifestId || approval.merge !== merge ||
          approval.pendingId !== pendingId || statuses !== prior) throw failure('withheld')
      if (!selected || probes !== 4 || records.length < 6 || records.length % 2 ||
          records.some(r => !r.reaped || !r.delivered) || next[0].closed !== records.length) throw failure('process')
      audit.attempts++
      if (interruption === 'declined') {
        audit.authority = 'declined'
        note('declined')
        return null
      }
      if (interruption === 'unknown') {
        audit.authority = 'unknown'
        audit.publisher = 'unknown'
        note('unknown')
        return undefined
      }
      decision = Object.freeze({ operation, manifestId, binding, result: 'committed' })
      audit.authority = 'committed'
      note('T1')
      if (interruption === 'receipt-lost') {
        audit.publisher = 'unknown'
        note('receipt-lost')
        return undefined
      }
      audit.receipt = 'received'
      return decision
    }
    function confirmPublisher(receipt) {
      if (!isGateRun(scope) || !decision || receipt !== decision || acknowledgement ||
          statuses !== prior || pendingMerge !== merge) throw failure('withheld')
      audit.receipt = 'verified'
      if (interruption === 'confirmation-offline') {
        audit.publisher = 'unknown'
        note('confirmation-offline')
        return null
      }
      acknowledgement = Object.freeze({ receipt, operation, binding })
      audit.publisher = 'confirmed'
      note('T2')
      return acknowledgement
    }
    function beginFinal(confirmation) {
      if (!isGateRun(scope) || !acknowledgement || confirmation !== acknowledgement ||
          audit.finalCheck !== 'not-run') throw failure('withheld')
      audit.finalCheck = 'checking'
    }
    function blockFinal(outcome) {
      if (audit.finalCheck === 'checking') audit.finalCheck = outcome === 'rejected' ? 'rejected' : 'unknown'
    }
    function consume(confirmation, proof) {
      const issued = scope.finalProof
      scope.finalProof = null
      if (!isGateRun(scope) || !decision || !acknowledgement || confirmation !== acknowledgement ||
          confirmation.receipt !== decision || confirmation.operation !== operation || confirmation.binding !== binding ||
          audit.receipt !== 'verified' || audit.finalCheck !== 'checking' ||
          !issued || issued !== proof || proof.result !== 'passed' || proof.operation !== operation ||
          proof.binding !== binding || proof.manifestId !== manifestId || proof.merge !== merge ||
          proof.pendingId !== pendingId || proof.writer !== writer ||
          statuses !== prior || pendingMerge !== merge ||
          statuses[0].state !== 'pending' || statuses[0].id !== pendingId ||
          records.length !== next[0].closed || records.some(r => !r.reaped || !r.delivered)) throw failure('withheld')
      audit.finalCheck = 'passed'
      audit.finalEvidence = { ...proof }
      if (interruption === 'consumer-offline') {
        note('consumer-offline')
        return false
      }
      // This synchronous in-memory replacement is the only effective simulated success.
      acknowledgement = null
      statuses = next
      audit.consumer = 'eligible'
      note('T3')
      return true
    }
    return Object.freeze({ id: next[0].id, operation, binding, read: () => structuredClone(next),
      commit, confirmPublisher, beginFinal, blockFinal, consume })
  }
  return Object.freeze({
    open(owner) {
      if (scope || !isGateRun(owner)) throw failure('withheld')
      scope = owner
      return { execute, review, publish, stageApproval }
    },
    snapshot: () => structuredClone({ statuses, records, audit }),
  })
}
