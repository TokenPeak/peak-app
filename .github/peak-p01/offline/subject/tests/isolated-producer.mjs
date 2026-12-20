// Fixed offline fault fixture. No paths, imports from disk, provider code or status API.
import { createHash } from 'node:crypto'
import { readFileSync, writeSync } from 'node:fs'

const mark = 'OfflineTrapZ'
const raw = readFileSync(0)
const { mode, kind, provider, id, first, count } = JSON.parse(raw)
if (['fs.read', 'fs.write', 'child', 'worker', 'addons'].some(k => process.permission.has(k)) ||
    Object.keys(process.env).some(k => k !== '__CF_USER_TEXT_ENCODING')) throw Error('rights')
function reply() {
  if (kind === 'pull') return 'offline.invalid/' + provider + '@sha256:' + (provider === 'codex' ? 'a' : 'b').repeat(64)
  if (kind === 'probe') return provider + ' 0.0.0'
  const report = {
    verdict: mode === 'veto' ? 'BLOCK' : 'PASS', complete: true, reviewId: id,
    reviewedFiles: Array.from({ length: count }, (_, i) => first + i), findings: [],
  }
  if (mode === 'coverage') report.reviewedFiles.pop()
  if (mode === 'wrong-result') report.reviewId = 'invalid'
  if (mode === 'p1') report.findings.push({ file: first, line: 1, category: 'tests', severity: 'P1' })
  if (provider === 'claude') return JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, structured_output: report,
  })
  return [{ type: 'thread.started' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(report) } },
    { type: 'turn.completed' }].map(item => JSON.stringify(item)).join('\n')
}
function send(data) {
  for (let i = 0; i < data.length;) i += writeSync(1, data, i, data.length - i)
}
let body = Buffer.from(reply())
if (kind !== 'review' && mode === 'wrong-result') body = Buffer.from('wrong-target')
if (mode === 'malformed') body = Buffer.from(mark)
if (mode === 'bad-utf8') body = Buffer.concat([body, Buffer.of(0xc3, 0x28)])
if (mode === 'oversize') body = Buffer.alloc((kind === 'review' ? 512000 : 16384) + 1, 32)
if (mode === 'extra-body') body = Buffer.concat([body, Buffer.from(mark)])
if (mode === 'no-body') body = Buffer.alloc(0)
const header = Buffer.alloc(40)
header.write('PRV1')
createHash('sha256').update(raw).digest().copy(header, 4)
header.writeUInt32BE(body.length, 36)
if (mode === 'wrong-binding') header[6] ^= 1
if (mode === 'wrong-version') header[3] ^= 1
if (mode === 'wrong-length') header.writeUInt32BE(body.length + 1, 36)
const frame = Buffer.concat([header, body])
switch (mode) {
  case 'empty': break
  case 'truncated-header': send(header.subarray(0, 12)); break
  case 'truncated': send(frame.subarray(0, -1)); break
  case 'extra-frame': send(frame); send(frame); break
  case 'split': send(frame.subarray(0, 6)); send(frame.subarray(6)); break
  default: send(frame)
}
if (mode === 'stderr') writeSync(2, mark)
if (mode === 'late-stderr') setImmediate(() => writeSync(2, mark))
if (mode === 'nonzero') process.exitCode = 3
if (mode === 'killed') process.kill(process.pid, 'SIGKILL')
if (mode === 'timeout') setInterval(() => {}, 60000)
if (mode === 'crash') throw Error(mark)
if (['locked', 'proxy', 'deep', 'detached'].includes(mode)) {
  // The frame is complete. Even a fault in beforeExit must prevent delivery.
  process.once('beforeExit', () => {
    const p = Promise.reject(Error(mark))
    if (mode === 'locked') Object.defineProperty(p, 'constructor', { get() { throw Error(mark) } })
    if (mode === 'proxy') new Proxy(p, { get() { throw Error(mark) } })
    if (mode === 'deep') Array.from({ length: 400 }).reduce(value => ({ value }), p)
  })
}
