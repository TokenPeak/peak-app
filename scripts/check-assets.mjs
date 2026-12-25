import { readFileSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { formatVersionLabel, readVersionConfig } from './version.ts'
import { countUpdates, resolveSiteVersion } from './site-version.mjs'

const [mode, directory = 'dist'] = process.argv.slice(2)
const built = mode === '--dist'
if (mode && !built) throw new Error('Usage: node scripts/check-assets.mjs [--dist [directory]]')
const publicRoot = built ? directory : 'public'

function requireAsset(file, sizes) {
  const stats = statSync(file, { throwIfNoEntry: false })
  if (!stats?.isFile() || !stats.size) throw new Error(`${file}: missing or empty file`)

  if (file.endsWith('.svg')) {
    const svg = readFileSync(file, 'utf8')
    if (!/^\s*<svg\b[^>]*\bviewBox=["'][^"']+["']/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) {
      throw new Error(`${file}: expected an SVG root with a viewBox`)
    }
    if (/\b(?:href|src)\s*=\s*["'](?:https?:)?\/\//i.test(svg)) {
      throw new Error(`${file}: unexpected remote resource`)
    }
  }
  if (file.endsWith('.png')) {
    const image = readFileSync(file)
    if (image.length < 24 || image.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
      throw new Error(`${file}: invalid PNG header`)
    }
    const actual = image.readUInt32BE(16) + 'x' + image.readUInt32BE(20)
    if (sizes && sizes !== actual) throw new Error(`${file}: expected ${sizes}, got ${actual}`)
  }
}

function requirePublicAsset(url, sizes) {
  if (typeof url !== 'string' || !/^\/[^/]/.test(url)) throw new Error('Expected a root-relative asset URL')
  const file = join(publicRoot, url.split(/[?#]/)[0])
  if (!resolve(file).startsWith(resolve(publicRoot) + sep)) throw new Error('Asset outside the public directory')
  requireAsset(file, sizes)
}

function readJson(file) {
  requireAsset(file)
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new Error(`${file}: invalid JSON`)
  }
}

function checkPage() {
  const index = built ? join(directory, 'index.html') : 'index.html'
  const html = readFileSync(index, 'utf8')
  const links = new Set()
  const modules = []
  for (const [tag] of html.matchAll(/<(?:link|script)\b[^>]*>/gi)) {
    const attributes = Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)]
      .map(([, name, value]) => [name, value]))
    const { href, rel, sizes, type, src } = attributes
    if (href?.startsWith('/')) {
      requirePublicAsset(href, sizes)
      if (rel === 'manifest' && href !== '/site.webmanifest') throw new Error(`${index}: wrong manifest URL`)
      links.add(rel)
    }
    if (built && src?.startsWith('/')) {
      requirePublicAsset(src)
      if (type === 'module') {
        links.add('module')
        modules.push(join(publicRoot, src))
      }
    }
  }
  const required = ['icon', 'apple-touch-icon', 'manifest']
  if (built) required.push('module', 'stylesheet')
  for (const name of required) {
    if (!links.has(name)) throw new Error(`${index}: missing local ${name}`)
  }

  const manifest = readJson(join(publicRoot, 'site.webmanifest'))
  if (!manifest.name || !manifest.short_name || !Array.isArray(manifest.icons) || !manifest.icons.length) {
    throw new Error('site.webmanifest needs name, short_name and icons')
  }
  for (const icon of manifest.icons) {
    if (!icon.sizes || !icon.type) throw new Error('site.webmanifest icon needs sizes and type')
    requirePublicAsset(icon.src, icon.sizes)
  }
  requirePublicAsset('/apple-touch-icon.png', '180x180')
  requirePublicAsset('/og.jpg')
  return modules
}

function checkRegistry() {
  const registry = readFileSync('src/ui/assets.ts', 'utf8')
  const imports = [...registry.matchAll(/^import\s+(\w+)\s+from\s+["']([^"']+\.(?:svg|png|jpe?g|webp|gif))["']/gim)]
  const entries = registry.match(/export const assets\s*=\s*\{([^}]+)\}/)?.[1].split(',').map(name => name.trim())
  if (!entries || !imports.length) throw new Error('src/ui/assets.ts: missing assets or image imports')
  for (const [, name, specifier] of imports) {
    const file = join('src/ui', specifier)
    if (!entries.includes(name)) throw new Error(`${file}: ${name} is not registered in assets`)
    requireAsset(file)
  }
}

function checkTonManifest() {
  const file = join(directory, 'tonconnect-manifest.json')
  const { name, url, iconUrl } = readJson(file)
  const app = URL.parse(url)
  if (name !== 'Peak' || !app || !['http:', 'https:'].includes(app.protocol) ||
      app.username || app.password || app.search || app.hash || iconUrl !== app.origin + '/apple-touch-icon.png') {
    throw new Error(`${file}: check the app name, public HTTP(S) origin and iconUrl`)
  }
}

async function checkVersion(modules) {
  const expected = resolveSiteVersion(readVersionConfig(), readFileSync('CHANGELOG.md', 'utf8'), process.env, countUpdates)
  const version = readJson(join(directory, 'version.json'))
  if (!isDeepStrictEqual(version, expected)) throw new Error('version.json does not match the build inputs')
  if (expected.binding && !readFileSync(join(directory, 'index.html'), 'utf8').includes(`name="peak-release" content="${expected.binding}"`)) {
    throw new Error('Missing deployment binding in the HTML entry')
  }
  const label = formatVersionLabel(expected)
  // Vite may emit a string literal or a template literal. Match the complete
  // value so a dev suffix cannot pass as a production label.
  const hasLabel = modules.some(file => {
    const source = readFileSync(file, 'utf8')
    return ['"', "'", '`'].some(quote => source.includes(quote + label + quote))
  })
  if (!hasLabel) {
    throw new Error('The application bundle does not contain the expected profile version')
  }
}

const modules = checkPage()
if (built) {
  checkTonManifest()
  await checkVersion(modules)
} else {
  checkRegistry()
}
console.log(built ? 'Build output checks passed.' : 'Source asset checks passed.')
