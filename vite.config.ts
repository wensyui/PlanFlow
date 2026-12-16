import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join, relative, resolve, sep } from 'node:path'
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'

const functionsRoot = resolve('functions')

interface FunctionRoute {
  file: string
  params: Record<string, string>
}

/**
 * Resolve a Pages Functions file the same way Cloudflare does for the subset
 * used by this project: literal files, index files and single [param] segments.
 * Only used by the Vite dev server; production routing stays on Cloudflare.
 */
function resolveFunctionRoute(pathname: string): FunctionRoute | null {
  const segments = pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (segments.length === 0) return null
  if (segments.some(segment => segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\'))) return null

  const walk = (directory: string, index: number, params: Record<string, string>): FunctionRoute | null => {
    if (index === segments.length) {
      const indexFile = join(directory, 'index.ts')
      return existsSync(indexFile) ? { file: indexFile, params } : null
    }
    const segment = segments[index]
    const literal = join(directory, segment)
    if (existsSync(literal) && statSync(literal).isDirectory()) {
      const found = walk(literal, index + 1, params)
      if (found) return found
    }
    if (!existsSync(directory)) return null
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const dynamic = /^\[([^\]]+)\](\.ts)?$/.exec(entry.name)
      if (!dynamic) continue
      if (entry.isDirectory()) {
        const found = walk(join(directory, entry.name), index + 1, { ...params, [dynamic[1]]: segment })
        if (found) return found
      } else if (index === segments.length - 1 && dynamic[2]) {
        return { file: join(directory, entry.name), params: { ...params, [dynamic[1]]: segment } }
      }
    }
    if (index === segments.length - 1) {
      const file = `${literal}.ts`
      if (existsSync(file) && statSync(file).isFile()) return { file, params }
    }
    return null
  }

  return walk(functionsRoot, 0, {})
}

async function readRequestBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const method = (request.method || 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') return undefined
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function requestHeaders(request: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue
    if (['host', 'connection', 'content-length', 'transfer-encoding'].includes(key.toLowerCase())) continue
    if (Array.isArray(value)) value.forEach(item => headers.append(key, item))
    else headers.set(key, value)
  }
  return headers
}

function sendDevError(response: ServerResponse, error: unknown): void {
  console.error('[planflow functions dev]', error)
  if (response.headersSent) return
  response.statusCode = 500
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify({ error: '本地 Functions 执行失败', code: 'dev_function_error' }))
}

/**
 * Serve /api/* Pages Functions from the real functions/ sources in `npm run dev`.
 * Plain Vite has no Functions runtime; without this bridge every AI/push API
 * request falls through to Vite and returns an empty 404 (broken SPA route).
 * Server-only values are read from .env / process env and never sent to the
 * browser bundle.
 */
function pagesFunctionsDev(): Plugin {
  return {
    name: 'planflow-pages-functions-dev',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      const env = { ...loadEnv(server.config.mode, server.config.root, ''), ...process.env }
      server.middlewares.use((request, response, next) => {
        if (!request.url) return next()
        const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`)
        if (!url.pathname.startsWith('/api/')) return next()
        void (async () => {
          const route = resolveFunctionRoute(url.pathname)
          if (!route) return next()
          const body = await readRequestBody(request)
          const init: RequestInit = { method: request.method, headers: requestHeaders(request) }
          if (body !== undefined) init.body = body
          const functionModule = await server.ssrLoadModule(`/${relative(server.config.root, route.file).split(sep).join('/')}`) as {
            onRequest?: (context: { request: Request; env: Record<string, string | undefined>; params: Record<string, string> }) => Promise<Response>
          }
          if (typeof functionModule.onRequest !== 'function') {
            response.statusCode = 500
            response.setHeader('Content-Type', 'application/json; charset=utf-8')
            response.end(JSON.stringify({ error: 'Functions 路由缺少 onRequest', code: 'dev_function_invalid' }))
            return
          }
          const result = await functionModule.onRequest({
            request: new Request(url, init),
            env,
            params: route.params,
          })
          response.statusCode = result.status
          result.headers.forEach((value, key) => {
            if (key.toLowerCase() !== 'content-encoding') response.setHeader(key, value)
          })
          if (result.status === 204 || result.status === 304) {
            response.end()
            return
          }
          response.end(Buffer.from(await result.arrayBuffer()))
        })().catch(error => sendDevError(response, error))
      })
    },
  }
}

// Start DNS/TLS while the application bundle downloads. Only the public origin
// is emitted, and local-only builds do not initiate a connection.
function cloudPreconnect(): Plugin {
  let origin = ''
  return {
    name: 'planflow-cloud-preconnect',
    apply: 'build',
    configResolved({ env }) {
      if (!(env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY)) return
      if (!env.VITE_SUPABASE_URL?.startsWith('https://')) return
      origin = new URL(env.VITE_SUPABASE_URL).origin
    },
    transformIndexHtml() {
      return origin ? [{ tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: 'anonymous' }, injectTo: 'head-prepend' }] : []
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    pagesFunctionsDev(),
    cloudPreconnect(),
    {
      name: 'planflow-sw-build-version',
      closeBundle() {
        try {
          const dist = resolve('dist')
          const index = readFileSync(resolve(dist, 'index.html'))
          const version = createHash('sha256').update(index).digest('hex').slice(0, 10)
          const swPath = resolve(dist, 'sw.js')
          const sw = readFileSync(swPath, 'utf8').replace(
            /const CACHE = '[^']+'/,
            `const CACHE = 'planflow-static-${version}'`,
          )
          writeFileSync(swPath, sw)
        } catch {
          // The static service worker is optional for non-Pages builds.
        }
      },
    },
  ],
})
