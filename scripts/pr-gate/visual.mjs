// Offline structural experiment. No provider, file, network or approval interface.
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { digest as hash, readBlob, readChangeSet, verifyTextChange } from './manifest.mjs'

const signature = Buffer.from('89504e470d0a1a0a', 'hex')

function check(condition) {
  if (!condition) throw new Error('Unsupported or incomplete visual evidence')
}

function paeth(left, top, corner) {
  const a = Math.abs(top - corner)
  const b = Math.abs(left - corner)
  const c = Math.abs(left + top - 2 * corner)
  return a <= b && a <= c ? left : b <= c ? top : corner
}

// Single 8-bit RGBA image. Reject every ancillary chunk, including metadata
// and APNG, before decompression. Never repair or ignore an undecoded suffix.
function decodePng(bytes, reserve) {
  check(bytes.subarray(0, 8).equals(signature))
  const parts = []
  let width, height
  let pos = 8
  while (true) {
    check(pos + 12 <= bytes.length)
    const n = bytes.readUInt32BE(pos)
    const end = pos + 8 + n
    check(end + 4 <= bytes.length && crc32(bytes.subarray(pos + 4, end)) === bytes.readUInt32BE(end))
    const name = bytes.toString('latin1', pos + 4, pos + 8)
    const data = bytes.subarray(pos + 8, end)
    if (pos === 8) {
      check(name === 'IHDR' && n === 13 && data.subarray(8).equals(Buffer.of(8, 6, 0, 0, 0)))
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      check(width > 0 && height > 0 && width <= 512 && height <= 512)
      reserve(width * height)
    } else if (name === 'IDAT') {
      check(n > 0 && parts.length < 64)
      parts.push(data)
    } else {
      check(name === 'IEND' && n === 0 && parts.length && end + 4 === bytes.length)
      break
    }
    pos = end + 4
  }
  const input = Buffer.concat(parts)
  const stride = width * 4
  const size = (stride + 1) * height
  const result = inflateSync(input, { info: true, maxOutputLength: size })
  check(result.buffer.length === size && result.engine.bytesWritten === input.length)
  const rgba = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1)
    const filter = result.buffer[row]
    check(filter <= 4)
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x
      const left = x < 4 ? 0 : rgba[i - 4]
      const top = y === 0 ? 0 : rgba[i - stride]
      const corner = x < 4 || y === 0 ? 0 : rgba[i - stride - 4]
      const prediction = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? top
        : filter === 3 ? (left + top) >>> 1 : paeth(left, top, corner)
      rgba[i] = result.buffer[row + 1 + x] + prediction
    }
  }
  return { encoding: 'png', width, height, rgba }
}

// Only bottom-up uncompressed BGRA32 with a 40-byte BITMAPINFOHEADER.
// An ambiguous AND mask, hidden row padding or legacy alpha is unsupported.
function decodeDib(bytes, width, height, reserve) {
  const maskStride = Math.ceil(width / 32) * 4
  const mask = 40 + width * height * 4
  check(bytes.length === mask + height * maskStride && bytes.readUInt32LE(0) === 40 &&
    bytes.readInt32LE(4) === width && bytes.readInt32LE(8) === height * 2 &&
    bytes.readUInt16LE(12) === 1 && bytes.readUInt16LE(14) === 32 &&
    bytes.subarray(16, 40).every(value => value === 0))
  reserve(width * height)
  const rgba = Buffer.alloc(width * height * 4)
  const expected = Buffer.alloc(maskStride * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = 40 + (y * width + x) * 4
      const dst = ((height - 1 - y) * width + x) * 4
      rgba[dst] = bytes[src + 2]
      rgba[dst + 1] = bytes[src + 1]
      rgba[dst + 2] = bytes[src]
      rgba[dst + 3] = bytes[src + 3]
      if (rgba[dst + 3] === 0) expected[y * maskStride + (x >>> 3)] |= 128 >>> (x % 8)
    }
  }
  check(expected.equals(bytes.subarray(mask)))
  return { encoding: 'dib32', width, height, rgba }
}

function decodeFrames(kind, bytes, reserve) {
  if (kind === 'png') return [{ ...decodePng(bytes, reserve), offset: 0, length: bytes.length }]
  check(kind === 'ico' && bytes.length >= 6 && bytes.readUInt32LE(0) === 65536)
  const count = bytes.readUInt16LE(4)
  let offset = 6 + count * 16
  check(count > 0 && count <= 8 && offset <= bytes.length)
  const frames = []
  const sizes = new Set()
  for (let i = 0; i < count; i++) {
    const pos = 6 + i * 16
    const width = bytes[pos] || 256
    const height = bytes[pos + 1] || 256
    const length = bytes.readUInt32LE(pos + 8)
    check(width === height && !sizes.has(width) && bytes.readUInt16LE(pos + 2) === 0 &&
      bytes.readUInt16LE(pos + 4) === 1 && bytes.readUInt16LE(pos + 6) === 32 &&
      bytes.readUInt32LE(pos + 12) === offset && length > 0 && offset + length <= bytes.length)
    sizes.add(width)
    const data = bytes.subarray(offset, offset + length)
    const frame = data.subarray(0, 8).equals(signature)
      ? decodePng(data, reserve) : decodeDib(data, width, height, reserve)
    check(frame.width === width && frame.height === height)
    frames.push({ ...frame, offset, length })
    offset += length
  }
  check(offset === bytes.length)
  return frames
}

function pngChunk(type, payload) {
  const bytes = Buffer.alloc(12 + payload.length)
  bytes.writeUInt32BE(payload.length)
  bytes.write(type, 4)
  payload.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}

// Concrete image bytes for an independent decoder check. Only digests of
// these buffers leave the offline inventory. Metadata never enters the output.
function encodeFrame({ width, height, rgba }) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const stride = width * 4
  const rows = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    rgba.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  return Buffer.concat([signature, pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))])
}

export function decodeRaster(kind, bytes, reserve = () => {}) {
  try {
    check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 512000)
    const frames = decodeFrames(kind, bytes, reserve)
    return frames.map((frame, index) => {
      const { width, height, encoding, offset, length, rgba } = frame
      let visible = false
      for (let pos = 0; pos < rgba.length; pos += 4) {
        if (rgba[pos + 3]) visible = true
        else check(rgba[pos] === 0 && rgba[pos + 1] === 0 && rgba[pos + 2] === 0)
      }
      check(visible)
      const png = encodeFrame(frame)
      const evidence = { index, encoding, width, height, offset, length,
        sourceSha256: hash(bytes.subarray(offset, offset + length)),
        rgbaSha256: hash(rgba), pngSha256: hash(png) }
      return { evidence, png }
    })
  } catch {
    throw new Error('Unsupported or incomplete visual evidence')
  }
}

function bindRevision(pr, run, pendingId, evidence) {
  const repository = 'TokenPeak/peak-app'
  const { jobs, policyId, workflowDigest } = evidence
  check(Array.isArray(jobs) && jobs.length === 2 &&
    jobs.every((job, i) => Array.isArray(job) && job.length === 2 && job[0] === 'verify (' + [24, 26][i] + ')'))
  const ids = [pr.number, run.workflow_id, run.id, run.run_attempt, pendingId, jobs[0][1], jobs[1][1]]
  const commits = [pr.base.sha, pr.head.sha, pr.merge_commit_sha]
  check(pr.state === 'open' && pr.draft === false && pr.mergeable === true &&
    pr.base.repo.full_name === repository && pr.head.repo.full_name === repository &&
    pr.base.ref === 'main' && pr.head.ref === 'dev' && run.head_sha === pr.head.sha &&
    ['Verify Peak', run.display_title].includes(run.name) && run.status === 'completed' && run.conclusion === 'success' &&
    run.head_branch === 'dev' && run.head_repository.full_name === repository &&
    run.repository.full_name === repository && run.pull_requests.some(link =>
      link.number === pr.number && link.base.sha === pr.base.sha && link.head.sha === pr.head.sha) &&
    run.event === 'pull_request' && run.path === '.github/workflows/verify.yml' &&
    run.display_title === 'peak-pr-' + pr.number + '-' + pr.merge_commit_sha &&
    ids.every(n => Number.isSafeInteger(n) && n > 0) &&
    commits.every(value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)) &&
    new Set(commits).size === 3 &&
    jobs[0][1] !== jobs[1][1] && [policyId, workflowDigest].every(value =>
      typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)))
  return { repository, number: pr.number, commits, workflow: run.workflow_id, run: run.id,
    attempt: run.run_attempt, pendingId, jobs: jobs.map(job => [...job]), policyId, workflowDigest }
}

// Computes an offline commitment, never a review manifest or a receipt.
// Caller inputs here are synthetic. Binding their values does not authenticate them.
export async function inspectVisualChanges(pr, run, pendingId, get, evidence) {
  try {
    const revision = bindRevision(pr, run, pendingId, evidence)
    const { files, records, baseTree, headTree, mergeTree } = await readChangeSet(pr, get)
    let pixels = 0
    let frameCount = 0
    function reserve(count) {
      pixels += count
      frameCount++
      check(pixels <= 2097152 && frameCount <= 32)
    }
    const inventory = []
    for (const record of records) {
      const { index, kind, filename, previous, status, left, right } = record
      const file = files[index - 1]
      const isRaster = kind === 'png' || kind === 'ico'
      const oldPath = previous ?? filename
      check([oldPath, filename].every(path => Buffer.from(path).toString('utf8') === path))
      if (isRaster) {
        check([oldPath, filename].every(path =>
          /^(?:public|src\/assets\/peak)\/[A-Za-z0-9_-]+\.(png|ico)$/.test(path)))
        check(file.additions === 0 && file.deletions === 0 && file.patch === undefined &&
          (file.changes === undefined || file.changes === 0))
      }
      const before = await readBlob(left, get)
      const after = await readBlob(right, get)
      function side(path, entry, bytes) {
        if (!entry) return null
        const frames = isRaster ? decodeRaster(kind, bytes, reserve).map(frame => frame.evidence) : []
        return { pathSha256: hash(path), mode: entry.mode, blob: entry.sha, length: entry.size,
          sha256: hash(bytes), frames }
      }
      const textSha256 = isRaster ? null : hash(JSON.stringify(verifyTextChange(record, file, before, after)))
      inventory.push({ index, status, kind, additions: file.additions, deletions: file.deletions, textSha256,
        before: side(oldPath, left, before), after: side(filename, right, after) })
    }
    check(frameCount > 0)
    const changeId = hash(JSON.stringify({ format: 'offline-rgba8-v1', revision,
      baseTree, headTree, mergeTree, inventory }))
    const binding = provider => hash(JSON.stringify(['offline-only', provider, changeId]))
    return { state: 'blocked', changeId, inventory, frameCount, pixels,
      bindings: { codex: binding('codex'), claude: binding('claude') } }
  } catch {
    throw new Error('Visual inspection blocked')
  }
}
