import react from '@vitejs/plugin-react'
import type { Connect, Plugin } from 'vite'
import { defineConfig, loadEnv } from 'vite'

const APP_NAME = 'Peak'

function manifestBody(origin: string) {
  return JSON.stringify(
    {
      url: origin,
      name: APP_NAME,
      iconUrl: `${origin}/icon-180.png`,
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const appUrl = (env.VITE_APP_URL || '').replace(/\/$/, '')

  return {
    plugins: [react(), tonconnectManifest(appUrl)],
    server: {
      cors: true,
    },
  }
})
