// Structural screening for synthetic review, never permission to send data.
// Accept a limited literal language. Do not decode, execute, interpolate,
// redact or forward an approximation of an unknown program.
const maxInput = 512000
const maxFields = 65536
const maxRuns = 18
const indicators = [
  'secret', 'passwd', 'password', 'passphrase', 'credential', 'privatekey',
  'accesskey', 'apikey', 'authtoken', 'token', 'seedphrase', 'mnemonic',
  'recoveryphrase', 'authorization', 'bearer', 'sessionid', 'cookie', 'webhook',
  'connectionstring', 'walletaddress', 'accountnumber', 'cardnumber', 'signingkey', 'encryptionkey',
  'keystore', 'keychain', 'sshkey', 'clientkey', 'personalid', 'emailaddress',
  'phonenumber', 'databaseurl', 'userticket', 'environmentvariable', 'processenv', 'importmetaenv',
  '密码', '口令', '私钥', '助记词', '凭据', '密钥',
  '令牌', '身份证', '银行卡', '手机号',
]
const sensitive = new RegExp(indicators.join('|'))

// Detect two complete fragments in either order, even with other files
// between them. Only vocabulary fragments are retained, never arbitrary values.
const peers = new Map()
for (const term of indicators) {
  for (let i = 2; i <= term.length - 2; i++) {
    const first = term.slice(0, i)
    const last = term.slice(i)
    for (const [part, other] of [[first, last], [last, first]]) {
      if (!peers.has(part)) peers.set(part, new Set())
      peers.get(part).add(other)
    }
  }
}
const decoder = /(?:base(?:16|32|58|64|85)|hex(?:lify|decode|encode)|btoa|atob|fromcharcode|fromcodepoint|unescape|decodeuri|encodeuri|bufferfrom|uint8array|arraybuffer|textdecoder|textencoder|eval|decrypt|keymaterial)/
const literal = /^const (?:title|label|caption|description|count|enabled) *= *(?:"[^"\r\n]*"|'[^'\r\n]*'|true|false|null|-?\d{1,9});?$/
const prose = /^[a-zA-Z0-9_\p{Script=Han}.,!?，。！？、 -]*$/u
const pathPart = /^[a-zA-Z0-9_\p{Script=Han}.-]+$/u
const markup = /^(?:<\/?(?:svg|g|path|rect|circle|line|polygon|polyline)(?: +(?:width|height|viewBox|x|y|cx|cy|r|d|points)="[0-9MmLlHhVvZzCcSsQqTtAa., +\-]+")* *\/?>|[ \t])+$/u

// Count changes of symbol rather than truncating long runs. This bounds
// opaque tokens while still admitting low-information text padding.
function opaque(value) {
  let runs = 0
  let last
  for (const char of value) {
    if (char !== last && ++runs > maxRuns) return true
    last = char
  }
  // Treat mixed alphabets as ambiguous even below the length ceiling.
  // This can reject ordinary identifiers too. Do not infer what they encode.
  return /[A-Z]{2}[a-z]|[a-z][A-Z]{2}/.test(value) ||
    (/[A-Z]/.test(value) && /[0-9]/.test(value)) ||
    (runs >= 8 && /[a-z][A-Z]/.test(value))
}

function folded(value) {
  return value.toLowerCase().replace(/[^a-z0-9\p{Script=Han}]/gu, '')
}

function unsafe(value) {
  const key = folded(value)
  return sensitive.test(key) || decoder.test(key) || /\d{10}|[a-f0-9]{12}/i.test(value) ||
    /(?:\d+[ ,.\t\r\n-]+){4}\d/.test(value)
}

function plain(value) {
  if (!prose.test(value)) return false
  for (const word of value.split(/[ .,!?，。！？、]+/u)) {
    if (opaque(word)) return false
  }
  return true
}

export function makeDisclosureScreen() {
  // Only keep enough adjacent symbols for a marker split across records.
  // Paths, file sides and hunk labels are separate channels. None is a
  // substitute for global data flow analysis.
  const tails = new Map()
  const expectedParts = new Set()
  function fragments(value) {
    for (const word of value.toLowerCase().split(/[^a-z]+/)) {
      if (expectedParts.has(word)) return false
      const complements = peers.get(word)
      if (complements) for (const other of complements) expectedParts.add(other)
    }
    return true
  }
  let fields = 0
  function adjacent(channel, value) {
    const combined = (tails.get(channel) ?? '') + folded(value)
    if (sensitive.test(combined) || decoder.test(combined)) return false
    tails.set(channel, combined.slice(-48))
    return true
  }
  function inspect(channel, value, kind) {
    if (typeof value !== 'string' || Buffer.byteLength(value) > maxInput ||
        /[\p{Cf}\p{Cs}]/u.test(value) || unsafe(value) || !adjacent(channel, value)) return false
    if (channel === 'path') {
      return fragments(value) && value.split('/').every(part => pathPart.test(part) && part.split('.').every(word => !opaque(word)))
    }
    for (const line of value.split(/\r?\n/)) {
      if (++fields > maxFields) return false
      if (kind === 'svg' && markup.test(line)) continue
      let atom = line
      if (literal.test(line)) {
        const rhs = line.slice(line.indexOf('=') + 1).trim().replace(/;$/, '')
        atom = /^['"]/.test(rhs) ? rhs.slice(1, -1) : rhs
      }
      if (!plain(atom) || !fragments(atom) || !adjacent(channel + '-values', atom)) return false
    }
    return true
  }
  return {
    record(record, file, before, after) {
      if (!inspect('path', record.filename) ||
          (record.previous !== undefined && !inspect('path', record.previous))) return false
      // V2 validates both full template versions with its closed grammar.
      // It sends only normalized labels. Every hunk label is still checked.
      if (record.kind !== 'template' &&
          (!inspect('before', before, record.kind) || !inspect('after', after, record.kind))) return false
      // V2 has already matched every payload line against the complete
      // blobs. Check the only further free-form input, each hunk heading.
      for (const line of file.patch.split('\n')) {
        if (!line.startsWith('@@ ')) continue
        const match = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@(?: (.*))?$/.exec(line)
        if (!match || !inspect('heading', match[1] ?? '')) return false
      }
      return true
    },
  }
}
