import { digest, ManifestError } from './manifest.mjs'
import { assess } from './review.mjs'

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
  if (!Array.isArray(manifest?.entries) || !manifest.entries.every(file =>
    ['text', 'template', 'svg'].includes(file?.kind))) {
    throw new ManifestError('Unsupported review input')
  }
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
    const input = inputs[provider]
    const result = assess(provider, await review(provider, input), input)
    log(provider + (result.passed ? ' PASS' : ' BLOCK'))
    for (const item of result.findings) {
      log(provider + ' ' + item.severity + ' ' + item.category + ' file #' + item.file + ' line ' + item.line)
    }
    return { provider, reviewId: input.id, ...result }
  }))
  const unavailable = results.flatMap((result, i) => result.status === 'rejected' ? [providers[i]] : [])
  if (unavailable.length) {
    return { state: 'error', description: unavailable.join(' and ') + ' incomplete or unavailable' }
  }
  if (!results.every(result => result.value.passed === true)) {
    return { state: 'failure', description: 'At least one review blocked this change' }
  }
  return { reports: results.map(result => result.value) }
}

export async function reviewAll(manifest, review, checkpoint, log) {
  const batches = makeBatches(manifest)
  const receipts = []
  // Reject even a bare inventory that cannot fit before spending any model budget.
  if (batches.length > 1) synthesis(manifest, receipts)
  let covered = 0
  log('Manifest ' + manifest.id + ', ' + manifest.entries.length + ' files, ' + batches.length + ' batches')
  for (const batch of batches) {
    await checkpoint()
    log('Reviewing files ' + batch.first + '-' + (batch.first + batch.count - 1))
    const inputs = Object.fromEntries(providers.map(provider => [provider, forProvider(provider, batch)]))
    const result = await reviewPair(inputs, review, log)
    if (result.state) return result
    if (batch.first !== covered + 1) throw new Error('Non-contiguous batches')
    covered += batch.count
    receipts.push({ first: batch.first, count: batch.count, reports: result.reports })
  }
  if (covered !== manifest.entries.length || !covered) throw new Error('Incomplete coverage')
  if (batches.length > 1) {
    await checkpoint()
    log('Reviewing cross-batch risks')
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
