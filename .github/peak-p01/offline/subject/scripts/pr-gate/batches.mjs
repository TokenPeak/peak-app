import { digest, ManifestError, requireScreenedManifest } from './manifest.mjs'
import { assessExecution } from './review.mjs'
import { description, failure, writeLog } from './diagnostics.mjs'

const providers = ['codex', 'claude']
const maxBytes = 96000
const maxBatches = 12

function envelope(manifest, number, total, files) {
  return JSON.stringify({
    version: manifest.version, manifestId: manifest.id, phase: 'patches',
    batch: number, total, files,
  })
}

// Whole entries only. Budget for the longest batch numbers before issuing any request.
export function makeBatches(manifest) {
  requireScreenedManifest(manifest)
  const groups = []
  let group = []
  for (const file of manifest.entries) {
    const candidate = [...group, file]
    if (candidate.length > 32 || Buffer.byteLength(envelope(manifest, maxBatches, maxBatches, candidate)) > maxBytes) {
      if (!group.length) throw new ManifestError('File does not fit one batch')
      groups.push(group)
      group = []
    }
    group.push(file)
  }
  groups.push(group)
  if (!group.length || groups.length > maxBatches) throw new ManifestError('Batch limit exceeded')
  return groups.map((files, index) => {
    const data = envelope(manifest, index + 1, groups.length, files)
    if (Buffer.byteLength(data) > maxBytes) throw new ManifestError('Batch exceeds input limit')
    return { phase: 'patches', first: files[0].index, count: files.length, data }
  })
}

export function forProvider(provider, batch) {
  return { ...batch, id: digest(provider + '\n' + batch.data) }
}

function synthesis(manifest, receipts) {
  // The final pass sees paths, coverage and typed findings, not raw model prose.
  const files = manifest.entries.map(({ index, filename, previous, kind, status, additions, deletions }) =>
    ({ index, filename, previous, kind, status, additions, deletions }))
  const data = JSON.stringify({
    version: manifest.version, manifestId: manifest.id, phase: 'cross-batch', files, receipts,
  })
  if (Buffer.byteLength(data) > maxBytes) throw new ManifestError('Cross-batch input limit exceeded')
  return { phase: 'cross-batch', first: 1, count: files.length, data }
}

async function reviewPair(inputs, review, log) {
  const results = await Promise.allSettled(providers.map(async provider => {
    const input = Object.freeze(inputs[provider])
    const result = await assessExecution(provider, input, review)
    return { provider, reviewId: input.id, ...result }
  }))
  // Drain both in-flight requests, then serialize diagnostics. A rejected log
  // must not be mistaken for an unavailable provider or escape as a detached promise.
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    const { provider, passed, findings } = result.value
    await writeLog(() => log(provider + (passed ? ' PASS' : ' BLOCK')))
    for (const item of findings) {
      await writeLog(() => log(provider + ' ' + item.severity + ' ' + item.category +
        ' file #' + item.file + ' line ' + item.line))
    }
  }
  const unavailable = results.flatMap((result, i) => result.status === 'rejected' ? [providers[i]] : [])
  if (unavailable.length) {
    const reasons = new Set(results.filter(result => result.status === 'rejected')
      .map(result => description(result.reason) ?? 'Reviewer execution failed'))
    const detail = reasons.size === 1 ? [...reasons][0] : 'Multiple reviewer failures'
    return { state: 'error', description: unavailable.join(' and ') + ' incomplete or unavailable. ' + detail }
  }
  if (!results.every(result => result.value.passed === true)) {
    return { state: 'failure', description: 'At least one review blocked this change' }
  }
  return { reports: results.map(result => result.value) }
}

export async function reviewAll(manifest, review, checkpoint, log) {
  const batches = makeBatches(manifest)
  if (!manifest.version.evidence) throw new ManifestError('Missing review evidence')
  async function beforePair(message) {
    await writeLog(() => log(message))
    // Check freshness after the potentially asynchronous log, before dispatch.
    try {
      if (await checkpoint() !== false) return
    } catch {
      throw failure('checkpoint')
    }
    throw failure('checkpoint')
  }
  const receipts = []
  // Reject even a bare inventory that cannot fit before spending any model budget.
  if (batches.length > 1) synthesis(manifest, receipts)
  let covered = 0
  await writeLog(() => log('Manifest ' + manifest.id + ', ' + manifest.entries.length + ' files, ' + batches.length + ' batches'))
  for (const batch of batches) {
    await beforePair('Reviewing files ' + batch.first + '-' + (batch.first + batch.count - 1))
    const inputs = Object.fromEntries(providers.map(provider => [provider, forProvider(provider, batch)]))
    const result = await reviewPair(inputs, review, log)
    if (result.state) return result
    if (batch.first !== covered + 1) throw new Error('Non-contiguous batches')
    covered += batch.count
    receipts.push({ first: batch.first, count: batch.count, reports: result.reports })
  }
  if (covered !== manifest.entries.length || !covered) throw new Error('Incomplete coverage')
  if (batches.length > 1) {
    await beforePair('Reviewing cross-batch risks')
    // Keep the second pass independent. Neither service receives the other's findings.
    const inputs = Object.fromEntries(providers.map(provider => {
      const ownReceipts = receipts.map(({ first, count, reports }) => ({
        first, count, report: reports.find(report => report.provider === provider),
      }))
      return [provider, forProvider(provider, synthesis(manifest, ownReceipts))]
    }))
    const final = await reviewPair(inputs, review, log)
    if (final.state) return final
  }
  return { state: 'success', description: 'Codex, Claude Code and Node 24/26 passed' }
}
