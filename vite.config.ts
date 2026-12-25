import react from '@vitejs/plugin-react'
import type { Connect, Plugin } from 'vite'
import { defineConfig, loadEnv } from 'vite'
import { readFileSync } from 'node:fs'
import { formatVersionLabel, readVersionConfig } from './scripts/version.ts'
import { fetchUpdates, resolveSiteVersion } from './scripts/site-version.mjs'

const APP_NAME = 'Peak'

// Analytics opt-out leaves raw proof debug logs and launch-parameter caching enabled.
// Only transform these installed ESM modules. Fail closed if their storage code changes.
export function protectTonConnect(code: string, id: string) {
  const module = /\/node_modules\/@tonconnect\/(sdk\/lib\/esm|ui\/lib)\/index\.mjs(?:\?|$)/.exec(id)
  if (!module) return
  const sanitized = module[1] === 'sdk/lib/esm'
    ? code.replace(/\w+\.setItem\(LAUNCH_PARAMS_STORAGE_KEY, JSON\.stringify\(initParams\)\)/, 'void 0')
    : code.replace('return localStorage;', 'return InMemoryStorage.getInstance();')
  if (sanitized === code) throw new Error('Review TON Connect storage guards before upgrading')
  return sanitized.replace(/\bconsole\.(?:log|debug|warn|error)\(/g, '(() => {})(')
}

function manifestBody(origin: string) {
  return JSON.stringify(
    {
      url: origin,
      name: APP_NAME,
      iconUrl: `${origin}/apple-touch-icon.png`,
    },
    null,
    2,
  )
}

function requestOrigin(req: Connect.IncomingMessage) {
  const host = req.headers.host ?? 'localhost:5173'
  const forwarded = req.headers['x-forwarded-proto']
  const proto =
    (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() || 'http'
  return `${proto}://${host}`
}

function tonconnectManifest(appUrl: string): Plugin {
  const serve: Connect.NextHandleFunction = (req, res, next) => {
    const path = req.url?.split('?')[0]
    if (path !== '/tonconnect-manifest.json') {
      next()
      return
    }

    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Cache-Control', 'no-store')
    res.end(manifestBody(appUrl || requestOrigin(req)))
  }

  return {
    name: 'tonconnect-manifest',
    configureServer(server) {
      server.middlewares.use(serve)
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve)
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'tonconnect-manifest.json',
        source: manifestBody(appUrl || 'http://localhost:4173'),
      })
    },
  }
}

/** 分享卡片的网址和图片。抓取方只认完整地址，所以没有 VITE_APP_URL 时不加。 */
function shareTags(appUrl: string): Plugin {
  return {
    name: 'share-tags',
    transformIndexHtml() {
      if (!appUrl) return []
      return Object.entries({
        'og:url': `${appUrl}/`,
        'og:image': `${appUrl}/og.jpg`,
        'og:image:type': 'image/jpeg',
        'og:image:width': '1200',
        'og:image:height': '630',
        'og:image:alt': 'Peak：五分钟，判断涨跌',
      }).map(([property, content]) => ({ tag: 'meta', attrs: { property, content }, injectTo: 'head' }))
    },
  }
}

/**
 * Vercel 构建的钱包网络必须与部署环境对应：Production 只能 mainnet，其他环境只能 testnet，错配时构建失败。
 * 值的判断与 src/network.ts 的 parseNetwork 相同。缺失或无效值不在这里拦截，运行时禁止连接钱包；
 * 没有 VERCEL_ENV（本地、CI）时不检查。
 */
export function getVercelNetworkError(vercelEnv: string | undefined, network: string | undefined): string | null {
  const value = network?.trim()
  if (!vercelEnv || (value !== 'mainnet' && value !== 'testnet')) return null
  const expected = vercelEnv === 'production' ? 'mainnet' : 'testnet'
  if (value === expected) return null
  return `VITE_TON_NETWORK=${value} is not allowed in Vercel builds with VERCEL_ENV=${vercelEnv}; only ${expected} is.`
}

export default defineConfig(async ({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const appUrl = (env.VITE_APP_URL || '').replace(/\/$/, '')

  const networkError = getVercelNetworkError(process.env.VERCEL_ENV, env.VITE_TON_NETWORK)
  if (networkError) throw new Error(networkError)

  const buildVersion = resolveSiteVersion(readVersionConfig(), readFileSync('CHANGELOG.md', 'utf8'), process.env, fetchUpdates)
  // 只有接入会员接口的构建才有登录数据，其余构建的 SDK 保持原样。
  const hasMemberApi = !!env.VITE_PEAK_ENV
  return {
    define: {
      peakVersion: JSON.stringify(buildVersion.version),
      peakVersionLabel: JSON.stringify(formatVersionLabel(buildVersion)),
    },
    plugins: [
      react(),
      tonconnectManifest(appUrl),
      shareTags(appUrl),
      hasMemberApi && { name: 'tonconnect-privacy', enforce: 'pre', transform: protectTonConnect },
      {
        name: 'peak-build-version',
        apply: 'build',
        transformIndexHtml() {
          if (!buildVersion.binding) return []
          return [{ tag: 'meta', attrs: { name: 'peak-release', content: buildVersion.binding } }]
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: JSON.stringify(buildVersion, null, 2) + '\n',
          })
          this.info(`Peak ${buildVersion.version} (${buildVersion.channel}, ${buildVersion.commit ?? 'local'})`)
        },
      },
    ],
    // Dev must run the same privacy transform as the production build.
    optimizeDeps: hasMemberApi ? {
      exclude: ['@tonconnect/ui-react', '@tonconnect/ui', '@tonconnect/sdk'],
      include: ['classnames', 'deepmerge', 'ua-parser-js'],
    } : {},
    server: {
      cors: true,
    },
  }
})
