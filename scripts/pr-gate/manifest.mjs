import { createHash } from 'node:crypto'

const sha = /^[a-f0-9]{40}$/
const pageSize = 100
const maxFiles = 300

export function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

// These errors are safe for logs. Never interpolate a path, a patch or a remote response.
export class ManifestError extends Error {}

function ensure(condition, reason) {
  if (!condition) throw new ManifestError(reason)
}

async function listFiles(pr, get) {
  const total = pr.changed_files
  ensure(Number.isSafeInteger(total) && total > 0 && total <= maxFiles, 'Invalid or excessive file count')
  const files = []
  for (let page = 1; files.length < total; page++) {
    const next = await get('/pulls/' + pr.number + '/files?per_page=' + pageSize + '&page=' + page)
    ensure(Array.isArray(next) && next.length === Math.min(pageSize, total - files.length) &&
      !(next.hasNextPage && files.length + next.length >= total),
      'Incomplete or excessive PR page')
    files.push(...next)
  }
  return files
}

async function commitTree(commit, get) {
  const record = await get('/git/commits/' + commit)
  ensure(record.sha === commit && typeof record.tree?.sha === 'string' && sha.test(record.tree.sha), 'Missing commit tree')
  return record.tree.sha
}

async function readTree(id, get) {
  const result = await get('/git/trees/' + id + '?recursive=1')
  ensure(result.sha === id && result.truncated === false && Array.isArray(result.tree), 'Incomplete Git tree')
  const entries = new Map()
  for (const entry of result.tree) {
    if (entry.type === 'tree' && entry.mode === '040000') continue
    ensure(typeof entry.path === 'string' && !entries.has(entry.path) &&
      typeof entry.sha === 'string' && sha.test(entry.sha), 'Invalid tree entry')
    entries.set(entry.path, entry)
  }
  return entries
}

function isSecret(text) {
  return /-----BEGIN [\w ]*PRIVATE KEY-----|(?:sk-(?:ant-|proj-)?|gh[pousr]_|github_pat_)[a-zA-Z0-9_-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}/.test(text) ||
    /(?:api[_-]?key|password|passwd|secret|access[_-]?token|mnemonic|seed[_-]?phrase|private[_-]?key)["']?\s*[:=]\s*["']?[a-z\d+/_=-]{8,}|bearer\s+[a-z\d._~+/-]{12,}|https?:\/\/[^/\s]+:[^/\s]+@/i.test(text)
}

// Inspect immutable text, not just prefixed diff lines: a key and its value may
// straddle context, deletion or hunk boundaries. Only exact workflow references
// are exceptions. The public template goes through its separate closed grammar.
function hasReleaseKey(text, filename) {
  const draft = filename === '.github/drafts/peak-release.yml.example'
  const safe = draft ? text.split('\n').filter(line =>
    !/^ +(?<name>PEAK_(?:LEDGER|VERCEL)_TOKEN): \$\{\{ secrets\.\k<name> \}\}$/.test(line)
  ).join('\n') : text
  // Do not infer whether code, comments or markup between a protected name and
  // a value are harmless. Even a bare mention requires separate review.
  return /PEAK_(?:LEDGER(?:_READ)?|VERCEL)_TOKEN/i.test(safe)
}

function classify(path) {
  ensure(typeof path === 'string' && path.length > 0 && path.length <= 512 &&
    !/[\p{Cc}\p{Cf}\\]/u.test(path) && !path.split('/').some(part => ['', '.', '..'].includes(part)) &&
    !isSecret(path) && !hasReleaseKey(path), 'Invalid or sensitive path')
  if (path === '.env.example') return 'template'
  ensure(!/(^|\/)(?:\.env(?:\.|$)|\.npmrc$|\.ssh\/|\.netrc$|\.aws\/|id_(?:rsa|ed25519)$|credentials(?:\.|$)|.*\.(?:pem|key|p12|pfx)$)/i.test(path),
    'Sensitive path requires separate handling')
  const rasterExtension = /\.(png|ico)$/i.exec(path)
  if (rasterExtension) return rasterExtension[1].toLowerCase()
  ensure(!/\.(?:jpe?g|webp|gif|bmp|avif|heic|tiff?|psd|pdf)$/i.test(path),
    'Image or document requires visual review')
  if (path === '.github/drafts/peak-release.yml.example') return 'text'
  if (/\.svg$/i.test(path)) return 'svg'
  ensure(/\.(?:tsx?|jsx?|[cm][jt]s|css|md|html?|txt|json|webmanifest|ya?ml|toml|xml|sh)$/i.test(path) ||
    /(^|\/)(?:\.gitignore|\.gitattributes|CODEOWNERS|Dockerfile)$/.test(path), 'Unsupported file type')
  return 'text'
}

function linkFiles(files, before, after) {
  const changed = new Set()
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const left = before.get(path)
    const right = after.get(path)
    if (left?.sha !== right?.sha || left?.mode !== right?.mode) changed.add(path)
  }
  let bytes = 0
  const records = files.map((file, index) => {
    const { filename, previous_filename: previous, status } = file
    const kind = classify(filename)
    const renamed = status === 'renamed'
    ensure(['modified', 'added', 'removed', 'renamed'].includes(status) &&
      (renamed ? previous !== filename && classify(previous) === kind : previous === undefined),
    'Unsupported change or cross-class rename')
    const oldPath = renamed ? previous : filename
    const left = before.get(oldPath)
    const right = after.get(filename)
    ensure(changed.delete(filename) && (!renamed || (changed.delete(oldPath) &&
      !after.has(oldPath) && !before.has(filename))) &&
      Boolean(left) === (status !== 'added') && Boolean(right) === (status !== 'removed') &&
      file.sha === (right ?? left).sha, 'Duplicate, missing or mismatched Git path')
    for (const entry of [left, right].filter(Boolean)) {
      ensure(entry.type === 'blob' && entry.mode === '100644' &&
        Number.isSafeInteger(entry.size) && entry.size >= 0 && entry.size <= 512000, 'Unsupported mode or blob size')
      bytes += entry.size
    }
    return { index: index + 1, filename, previous, status, kind, left, right }
  })
  ensure(changed.size === 0 && bytes <= 8000000, 'Unaccounted paths or excessive blob volume')
  return records
}

export async function readBlob(entry, get) {
  if (!entry) return null
  const blob = await get('/git/blobs/' + entry.sha)
  const encodedLength = 4 * Math.ceil(entry.size / 3)
  ensure(blob.sha === entry.sha && blob.size === entry.size && blob.encoding === 'base64' &&
    typeof blob.content === 'string' && blob.content.length <= encodedLength * 2 + 2, 'Missing Git blob')
  const encoded = blob.content.replace(/\r?\n/g, '')
  ensure(encoded.length === encodedLength, 'Invalid Git blob length')
  const bytes = Buffer.from(encoded, 'base64')
  ensure(encoded === bytes.toString('base64'), 'Invalid Git blob encoding')
  const hash = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
  ensure(bytes.length === entry.size && hash === entry.sha, 'Blob digest mismatch')
  return bytes
}

function readText(bytes) {
  if (!bytes) return ''
  const text = bytes.toString('utf8')
  ensure(Buffer.from(text).equals(bytes) && !/\p{Cc}/u.test(text.replace(/[\r\n\t]/g, '')) &&
    !text.startsWith('version https://git-lfs.github.com/spec/'), 'Binary or unsupported content')
  return text
}

function lines(text) {
  const parts = text.split('\n')
  if (parts.at(-1) === '') parts.pop()
  return parts
}

// Compare both sides of every hunk and all gaps against immutable blobs. Totals alone
// cannot detect a missing hunk replaced with an unrelated one of the same length.
function verifyPatch(file, before, after) {
  const { patch, additions, deletions } = file
  ensure(typeof patch === 'string' && Buffer.byteLength(patch) <= 96000 && patch.startsWith('@@ ') &&
    !isSecret(patch), 'Missing, sensitive or oversized patch')
  const source = lines(before)
  const target = lines(after)
  const diff = lines(patch)
  let oldLine = 0
  let newLine = 0
  let plus = 0
  let minus = 0
  function unchanged(end) {
    ensure(end >= oldLine && end <= source.length, 'Invalid patch offset')
    while (oldLine < end) {
      ensure(source[oldLine++] === target[newLine++] &&
        (oldLine === source.length && !before.endsWith('\n')) ===
        (newLine === target.length && !after.endsWith('\n')), 'Patch omitted changes')
    }
  }
  for (let i = 0; i < diff.length;) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(diff[i++])
    ensure(header, 'Malformed hunk')
    const oldCount = Number(header[2] ?? 1)
    const newCount = Number(header[4] ?? 1)
    unchanged(Number(header[1]) - Number(oldCount > 0))
    ensure(newLine === Number(header[3]) - Number(newCount > 0), 'Invalid new offset')
    const oldEnd = oldLine + oldCount
    const newEnd = newLine + newCount
    while (i < diff.length && !diff[i].startsWith('@@ ')) {
      const line = diff[i++]
      const marker = line[0]
      ensure([' ', '+', '-'].includes(marker), 'Invalid hunk line')
      const noNewline = diff[i] === '\\ No newline at end of file'
      if (noNewline) i++
      if (marker !== '+') {
        ensure(source[oldLine++] === line.slice(1) &&
          noNewline === (oldLine === source.length && !before.endsWith('\n')), 'Old text mismatch')
      }
      if (marker !== '-') {
        ensure(target[newLine++] === line.slice(1) &&
          noNewline === (newLine === target.length && !after.endsWith('\n')), 'New text mismatch')
      }
      if (marker === '+') plus++
      if (marker === '-') minus++
    }
    ensure(oldLine === oldEnd && newLine === newEnd, 'Incomplete hunk')
  }
  unchanged(source.length)
  ensure(newLine === target.length && plus === additions && minus === deletions && plus + minus > 0,
    'Incomplete patch or line counts')
}

// Use a closed vocabulary for this repository's public template. Unrecognized comments
// also block. No literal template, comment, URL or arbitrary default reaches either CLI.
const guidance = new Map([
  ['# 复制为 .env 后修改。Vite 只把 VITE_ 开头的变量暴露给浏览器代码。', 'public-vite-prefix'],
  ['# 改完需要重启 dev server。', 'restart-server'],
  ['# 应用对外地址，不要以斜杠结尾。', 'no-trailing-slash'],
  ['# 留空时使用当前页面地址，适合本机浏览器插件钱包。', 'use-current-origin'],
  ['# 真机钱包需要公网 HTTPS，例如 https://peak.example.com', 'public-https-example'],
  ['# VITE_TON_NETWORK', 'network-selector'],
  ['# 钱包连接的目标 TON 网络，只能是 mainnet 或 testnet（区分大小写，忽略首尾空格）。', 'network-literals'],
  ['# 缺失或其他值时禁止连接钱包，不会回退到任何网络。下面的 testnet 是本地建议值。', 'network-required'],
  ['# 正式环境用 mainnet，测试环境用 testnet。Vercel 上网络与环境不符时构建失败：Production 只能 mainnet，其他环境只能 testnet。', 'hosted-network-policy'],
  ['# 本地两套配置可放在 .env.mainnet.local / .env.testnet.local，用 --mode mainnet / --mode testnet 选择。', 'local-network-modes'],
  ['# 仅列出发布进程使用的变量。普通本地验证不需要任何凭据。禁止添加 VITE_ 前缀。', 'release-only-private-settings'],
  ['# 编号构建从平台读取 VERCEL_ENV、VERCEL_PROJECT_ID、VERCEL_DEPLOYMENT_ID 与 VERCEL_GIT_*。', 'hosted-build-metadata'],
  ['# 仅为受保护的编号构建配置团队标识、核准的策略摘要及最小只读授权，不向 PR 预览传递凭据。', 'protected-builder-only'],
  ['# PEAK_TEAM_ID=', 'commented-team-placeholder'],
  ['# PEAK_RELEASE_POLICY_DIGEST=', 'commented-policy-placeholder'],
  ['# PEAK_LEDGER_READ_' + 'TOKEN=', 'commented-reader-placeholder'],
  ['# 以下仅属于受保护的协调任务，绝不放入应用构建。草稿默认未启用。', 'coordinator-only-disabled'],
  ['# PEAK_RELEASE_ENABLED=false', 'commented-release-disabled'],
  ['# PEAK_RELEASE_SCOPE=', 'commented-scope-placeholder'],
  ['# PEAK_RELEASE_BASELINE=', 'commented-baseline-placeholder'],
  ['# PEAK_LEDGER_' + 'TOKEN=', 'commented-writer-placeholder'],
  ['# PEAK_VERCEL_' + 'TOKEN=', 'commented-provider-placeholder'],
  ['# 会员登录与钱包绑定。全部留空时不启用登录，应用照常打开并显示示例资料。', 'member-guidance-1'],
  ['# VITE_ 变量会进入浏览器，禁止填写凭据、令牌、签名或会话数据。', 'member-guidance-2'],
  ['# 启用时页面来源必须与 VITE_APP_URL 完全一致，VITE_TON_NETWORK 必须与目标环境对应：', 'member-guidance-3'],
  ['#   test        https://app.tokenpeak.online  testnet  https://api.tokenpeak.online', 'member-guidance-4'],
  ['#   production  https://app.tokenpeak.io      mainnet  接口地址待确认，确认后还要更新 src/api/apiConfig.ts', 'member-guidance-5'],
  ['# 以下均待服务端确认，缺失时关闭对应功能。只填格式或字段名，不填实际响应。', 'member-guidance-6'],
  ['# 登录过期时间的单位：unix-seconds 或 unix-milliseconds。', 'member-guidance-7'],
  ['# /api/me 的会员标识、昵称，/api/ton/wallets 的付款、收款地址：各填两个顶层字段名，以英文逗号分隔。', 'member-guidance-8'],
  ['# 服务端允许的签名域名，不含协议、端口或路径。', 'member-guidance-9'],
  ['# 一次性挑战的顶层字段名，data 本身为字符串时填 $。', 'member-guidance-10'],
  ['# 确认挑战值可以公开出现在钱包链接和二维码里之后才填 true。', 'member-guidance-11'],
])

// Member settings stay empty in the public template. Reviewers see labels only.
const memberSettings = new Map([
  ['VITE_PEAK_ENV', 'member-environment'],
  ['VITE_API_ORIGIN', 'member-api-origin'],
  ['VITE_PEAK_EXPIRY_FORMAT', 'member-expiry-format'],
  ['VITE_PEAK_PROFILE_FIELDS', 'member-profile-fields'],
  ['VITE_PEAK_WALLET_FIELDS', 'member-wallet-fields'],
  ['VITE_TON_PROOF_DOMAIN', 'member-proof-domain'],
  ['VITE_PEAK_PAYLOAD_FIELD', 'member-payload-field'],
  ['VITE_TON_PUBLIC_CHALLENGE', 'member-public-challenge'],
])

function publicTemplate(text) {
  const keys = new Set()
  return lines(text).map(line => {
    if (!line) return 'blank'
    if (guidance.has(line)) {
      ensure(!keys.has(line), 'Repeated template guidance')
      keys.add(line)
      return guidance.get(line)
    }
    const member = line.endsWith('=') && memberSettings.get(line.slice(0, -1))
    if (member) {
      ensure(!keys.has(line), 'Unapproved or duplicate template entry')
      keys.add(line)
      return { key: member, default: 'empty' }
    }
    const setting = /^(VITE_APP_URL|VITE_TON_NETWORK)=(.*)$/.exec(line)
    ensure(setting && !keys.has(setting[1]), 'Unapproved or duplicate template entry')
    const [, key, value] = setting
    keys.add(key)
    const allowed = key === 'VITE_APP_URL' ? ['', 'https://peak.example.com'] : ['', 'mainnet', 'testnet']
    ensure(allowed.includes(value), 'Unapproved template default')
    return { key, default: !value ? 'empty' : key === 'VITE_APP_URL' ? 'example-https-origin' : value }
  })
}

// Shared structure only. A raw change set is never a review manifest.
export async function readChangeSet(pr, get) {
  const files = await listFiles(pr, get)
  const baseTree = await commitTree(pr.base.sha, get)
  const headTree = await commitTree(pr.head.sha, get)
  const mergeTree = await commitTree(pr.merge_commit_sha, get)
  ensure(headTree === mergeTree, 'Update dev before review')
  const records = linkFiles(files, await readTree(baseTree, get), await readTree(mergeTree, get))
  let additions = 0
  let deletions = 0
  for (const file of files) {
    ensure([file.additions, file.deletions].every(n => Number.isSafeInteger(n) && n >= 0), 'Invalid line totals')
    additions += file.additions
    deletions += file.deletions
  }
  ensure(additions === pr.additions && deletions === pr.deletions, 'PR totals differ')
  return { files, records, baseTree, headTree, mergeTree }
}

export function verifyTextChange(record, file, left, right) {
  const { kind, filename, previous } = record
  ensure(['text', 'template', 'svg'].includes(kind), 'Image or document requires visual review')
  const before = readText(left)
  const after = readText(right)
  verifyPatch(file, before, after)
  if (kind !== 'template') {
    ensure(!hasReleaseKey(before, previous ?? filename) && !hasReleaseKey(after, filename) &&
      !hasReleaseKey(file.patch.replace(/^[ +-]/gm, ''), filename),
      'Sensitive release assignment')
  }
  if (kind === 'svg') {
    for (const text of [before, after]) {
      if (!text) continue
      ensure(/^\s*<svg\b[^>]*>[\s\S]*<\/svg>\s*$/i.test(text) &&
        !/<!|<\?|<\s*(?:[\w.-]+:)?(?:script|foreignObject|image|use|style|a|animate\w*|set)\b|\bon\w+\s*=|href\s*=|url\s*\(|javascript:|data:|&|\\|\bstyle\s*=/i.test(text),
        'Unrecognized, active or external SVG content')
    }
  }
  return kind === 'template'
    ? { before: publicTemplate(before), after: publicTemplate(after) }
    : file.patch
}

export async function makeManifest(pr, run, pendingId, get, evidence) {
  const { files, records, baseTree, mergeTree } = await readChangeSet(pr, get)
  ensure(records.every(record => ['text', 'template', 'svg'].includes(record.kind)),
    'Image or document requires visual review')
  const entries = []
  for (const record of records) {
    const { index, filename, previous, status, kind, left, right } = record
    const file = files[index - 1]
    const content = verifyTextChange(record, file, await readBlob(left, get), await readBlob(right, get))
    entries.push({ index, filename, previous, status, kind, from: left?.sha ?? null, to: right?.sha ?? null,
      additions: file.additions, deletions: file.deletions, content })
  }
  const version = {
    repository: pr.base.repo.full_name, number: pr.number,
    base: pr.base.sha, head: pr.head.sha, merge: pr.merge_commit_sha, baseTree, mergeTree,
    workflow: run.workflow_id, run: run.id, attempt: run.run_attempt, pendingId, evidence,
  }
  const id = digest(JSON.stringify({ version, entries }))
  return { version, id, entries }
}
