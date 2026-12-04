import { readFile } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { acquireListener } from '@mt/core'
import type { HttpRouteHandler } from '@mt/core'
// Runs started from the admin API load the project vault, so the optional `vlt:` / `keepass:`
// backends of @mt/plugins are registered for this process here.
import '@mt/plugins'
import {
  createRouterApp,
  handleRouterError,
  isRouterApiPath,
  prepareRouterRuntime,
} from '@mt/router/standalone'
import {
  type H3Event,
  createApp,
  createError,
  createRouter,
  defineEventHandler,
  getHeader,
  setResponseHeader,
  setResponseStatus,
  toNodeListener,
} from 'h3'
import agentAbortRoute from './routes/api/agent/sessions/[id]/abort.js'
import agentEventsRoute from './routes/api/agent/sessions/[id]/events.js'
import agentPromptRoute from './routes/api/agent/sessions/[id]/prompt.js'
import agentSessionsRoute from './routes/api/agent/sessions/index.js'
import editorTypingsRoute from './routes/api/editor/typings.js'
import filtersRoute from './routes/api/filters/index.js'
import fsFileRoute from './routes/api/fs/file.js'
import fsTreeRoute from './routes/api/fs/tree.js'
import { createHealthRoute } from './routes/api/health.js'
import infoRoute from './routes/api/info.js'
import registerIngestRoute from './routes/api/ingest/register.js'
import installRoute from './routes/api/install.js'
import liveEventsRoute from './routes/api/live/events.js'
import livePollRoute from './routes/api/live/poll.js'
import mcpRoute from './routes/api/mcp.js'
import pipelinesRoute from './routes/api/pipelines.js'
import pipelinesExplainRoute from './routes/api/pipelines/explain.js'
import pipelinesGraphRoute from './routes/api/pipelines/graph.js'
import pipelinesSourceRoute from './routes/api/pipelines/source.js'
import projectsRoute from './routes/api/projects.js'
import runRoute from './routes/api/runs/[id].js'
import artifactsRoute from './routes/api/runs/[id]/artifacts.js'
import eventsRoute from './routes/api/runs/[id]/events.js'
import inspectRoute from './routes/api/runs/[id]/inspect.js'
import itemsRoute from './routes/api/runs/[id]/items.js'
import pauseRoute from './routes/api/runs/[id]/pause.js'
import resumeRoute from './routes/api/runs/[id]/resume.js'
import stopRoute from './routes/api/runs/[id]/stop.js'
import runsRoute from './routes/api/runs/index.js'
import startRoute from './routes/api/runs/start.js'
import scriptRunRoute from './routes/api/scripts/[id].js'
import scriptStopRoute from './routes/api/scripts/[id]/stop.js'
import scriptsRoute from './routes/api/scripts/index.js'
import scriptsRunRoute from './routes/api/scripts/run.js'
import searchRoute from './routes/api/search/index.js'
import searchRebuildRoute from './routes/api/search/rebuild.js'
import secretsRoute from './routes/api/secrets.js'
import syncFilesRoute from './routes/api/sync/files.js'
import syncManifestRoute from './routes/api/sync/manifest.js'
import toolsRoute from './routes/api/tools/index.js'
import toolsRunRoute from './routes/api/tools/run.js'
import uiSettingsRoute from './routes/api/ui/settings.js'
import waypointsRoute from './routes/api/waypoints.js'
import workerHeartbeatRoute from './routes/api/workers/[id]/heartbeat.js'
import workerSignalsRoute from './routes/api/workers/[id]/signals.js'
import workersRoute from './routes/api/workers/index.js'
import { resetAgentSessions } from './utils/agent-sessions.js'
import { attachIngestMount, detachIngestMount } from './utils/ingest-forwarder.js'
import { assertSafeServeBind, checkBearer, resolveServeToken } from './utils/serve-auth.js'
import { closeSqlite, initSqlite } from './utils/sqlite.js'

export { resolveServeTokenRef } from './utils/serve-auth.js'

/**
 * Nitro-free runtime for the admin API. Mounts the very same h3 handlers that Nitro file-routing
 * serves in dev (`server/routes/api/**`) on a plain h3 app + `node:http`, so it runs under Node
 * and inside the Bun single-file binary (Bun implements `node:http`), without nitropack.
 */

/** Bundled UI: URL path -> file path (set by the Bun binary build as `globalThis.__MT_UI__`). */
export type BundledUi = Record<string, string>

/** Mount point supplied by `startBackend`; lets `createBackendApp` register its h3 app. */
export interface BackendMount {
  addRoute(path: string, handler: HttpRouteHandler): () => void
}

export interface StartBackendOptions {
  port?: number
  host?: string
  /** Directory with the built admin UI (vite `dist`). Ignored when `ui` is given. */
  uiDir?: string
  /** Bundled UI map (single-file binary). Defaults to `globalThis.__MT_UI__`. */
  ui?: BundledUi
  /** Mount the router API on the same port (default: true). */
  router?: boolean
  /** Bearer token for `/api/*`; resolved from CLI/env/config when omitted. Never logged. */
  token?: string
  /** Optional shared-listener mount (used by `startBackend`; tests can omit it). */
  mount?: BackendMount
  /** Project root to serve; defaults to `MT_PROJECT_ROOT` or cwd. */
  projectRoot?: string
}

export interface BackendHandle {
  host: string
  port: number
  url: string
  close(): Promise<void>
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
}

type UiLookup = (urlPath: string) => string | undefined

function bundledLookup(ui: BundledUi): UiLookup {
  return (p) => ui[p]
}

function dirLookup(dir: string): UiLookup {
  const root = resolve(dir)
  return (p) => {
    const full = normalize(join(root, p))
    return full === root || full.startsWith(root + sep) ? full : undefined
  }
}

async function tryRead(path: string | undefined): Promise<Buffer | null> {
  if (!path) return null
  try {
    return await readFile(path)
  } catch {
    return null
  }
}

/**
 * Cache policy for the UI shell (T400): the service worker and `index.html` may change without a
 * new URL, so browsers must revalidate them; Vite hashes every `assets/` name, so those are
 * immutable. `Service-Worker-Allowed` lets `/mt/sw.js` claim origin scope and cover root `/api/*`
 * GETs when the UI is mounted behind a path prefix.
 */
function setUiCacheHeaders(event: H3Event, file: string): void {
  if (file === '/sw.js') {
    setResponseHeader(event, 'Cache-Control', 'no-cache')
    setResponseHeader(event, 'Service-Worker-Allowed', '/')
    return
  }
  if (file === '/index.html') {
    setResponseHeader(event, 'Cache-Control', 'no-cache')
    return
  }
  if (file.startsWith('/assets/')) {
    setResponseHeader(event, 'Cache-Control', 'public, max-age=31536000, immutable')
  }
}

function uiHandler(lookup: UiLookup) {
  return defineEventHandler(async (event: H3Event) => {
    const method = event.method
    const pathname = decodeURIComponent((event.path ?? '/').split('?')[0] ?? '/')
    if (pathname.startsWith('/api/') || (method !== 'GET' && method !== 'HEAD')) {
      throw createError({ statusCode: 404, statusMessage: 'Not found' })
    }
    const wanted = pathname === '/' ? '/index.html' : pathname
    let file = wanted
    let body = await tryRead(lookup(wanted))
    if (!body && !extname(wanted)) {
      // SPA fallback
      file = '/index.html'
      body = await tryRead(lookup(file))
    }
    if (!body) throw createError({ statusCode: 404, statusMessage: 'Not found' })
    setResponseHeader(event, 'Content-Type', MIME[extname(file)] ?? 'application/octet-stream')
    setUiCacheHeaders(event, file)
    return method === 'HEAD' ? '' : body
  })
}

function serveAuthHandler(token: string) {
  return defineEventHandler((event: H3Event) => {
    const path = (event.path ?? '').split('?')[0] ?? ''
    if (!path.startsWith('/api/')) return
    if (path === '/api/health' && event.method === 'GET') return
    if (checkBearer(getHeader(event, 'authorization'), token)) return

    setResponseHeader(event, 'WWW-Authenticate', 'Bearer')
    setResponseStatus(event, 401)
    return { error: 'Unauthorized' }
  })
}

export function createBackendApp(
  options: Pick<
    StartBackendOptions,
    'uiDir' | 'ui' | 'router' | 'token' | 'mount' | 'projectRoot'
  > = {},
) {
  const app = createApp({
    onError(error, event) {
      if (isRouterApiPath(event.path ?? '')) handleRouterError(error, event)
    },
  })
  const projectRoot = options.projectRoot ?? process.env.MT_PROJECT_ROOT ?? process.cwd()
  app.use(
    defineEventHandler((event: H3Event) => {
      const context = event.context as { mtProjectRoot?: string }
      context.mtProjectRoot = projectRoot
    }),
  )
  // Before any route: one guard covers the admin API and the built-in router on the same port.
  if (options.token) app.use(serveAuthHandler(options.token))
  const adminRouter = createRouter()
  adminRouter.use('/api/health', createHealthRoute({ token: options.token }))
  adminRouter.use('/api/agent/sessions', agentSessionsRoute)
  adminRouter.use('/api/agent/sessions/:id/prompt', agentPromptRoute)
  adminRouter.use('/api/agent/sessions/:id/events', agentEventsRoute)
  adminRouter.use('/api/agent/sessions/:id/abort', agentAbortRoute)
  adminRouter.use('/api/info', infoRoute)
  adminRouter.use('/api/editor/typings', editorTypingsRoute)
  adminRouter.use('/api/fs/tree', fsTreeRoute)
  adminRouter.use('/api/fs/file', fsFileRoute)
  adminRouter.use('/api/pipelines', pipelinesRoute)
  adminRouter.use('/api/pipelines/graph', pipelinesGraphRoute)
  adminRouter.use('/api/pipelines/explain', pipelinesExplainRoute)
  adminRouter.use('/api/pipelines/source', pipelinesSourceRoute)
  adminRouter.use('/api/ingest/register', registerIngestRoute)
  adminRouter.use('/api/install', installRoute)
  adminRouter.use('/api/live/events', liveEventsRoute)
  adminRouter.use('/api/live/poll', livePollRoute)
  adminRouter.use('/api/runs', runsRoute)
  adminRouter.use('/api/runs/start', startRoute)
  adminRouter.use('/api/tools', toolsRoute)
  adminRouter.use('/api/tools/run', toolsRunRoute)
  adminRouter.use('/api/filters', filtersRoute)
  adminRouter.use('/api/secrets', secretsRoute)
  adminRouter.use('/api/mcp', mcpRoute)
  adminRouter.use('/api/search', searchRoute)
  adminRouter.use('/api/search/rebuild', searchRebuildRoute)
  adminRouter.use('/api/runs/:id', runRoute)
  adminRouter.use('/api/runs/:id/artifacts', artifactsRoute)
  adminRouter.use('/api/runs/:id/events', eventsRoute)
  adminRouter.use('/api/runs/:id/inspect', inspectRoute)
  adminRouter.use('/api/runs/:id/items', itemsRoute)
  adminRouter.use('/api/runs/:id/pause', pauseRoute)
  adminRouter.use('/api/runs/:id/resume', resumeRoute)
  adminRouter.use('/api/runs/:id/stop', stopRoute)
  adminRouter.use('/api/projects', projectsRoute)
  adminRouter.use('/api/scripts', scriptsRoute)
  adminRouter.use('/api/scripts/run', scriptsRunRoute)
  adminRouter.use('/api/scripts/:id', scriptRunRoute)
  adminRouter.use('/api/scripts/:id/stop', scriptStopRoute)
  adminRouter.use('/api/ui/settings', uiSettingsRoute)
  adminRouter.use('/api/sync/manifest', syncManifestRoute)
  adminRouter.use('/api/sync/files', syncFilesRoute)
  adminRouter.use('/api/waypoints', waypointsRoute)
  adminRouter.use('/api/workers', workersRoute)
  adminRouter.use('/api/workers/:id/heartbeat', workerHeartbeatRoute)
  adminRouter.use('/api/workers/:id/signals', workerSignalsRoute)
  app.use(adminRouter)

  if (options.router !== false) {
    const routerApp = createRouterApp()
    app.use({ match: (path) => isRouterApiPath(path), handler: routerApp.handler })
  }

  const bundled = options.ui ?? (globalThis as { __MT_UI__?: BundledUi }).__MT_UI__
  if (options.uiDir && !options.ui) app.use(uiHandler(dirLookup(options.uiDir)))
  else if (bundled && Object.keys(bundled).length > 0) {
    app.use(uiHandler(bundledLookup(bundled)))
  }
  options.mount?.addRoute('*', toNodeListener(app))
  return app
}

export async function startBackend(options: StartBackendOptions = {}): Promise<BackendHandle> {
  const host = options.host ?? 'localhost'
  const projectRoot = options.projectRoot ?? process.env.MT_PROJECT_ROOT ?? process.cwd()
  const token = await resolveServeToken({ token: options.token, projectRoot })
  // Refuse a non-loopback bind without a token before touching the router or the listener.
  assertSafeServeBind(host, token)
  if (options.router !== false) await prepareRouterRuntime({ host })
  initSqlite(projectRoot)

  const listener = await acquireListener(host, options.port ?? 3000)
  try {
    attachIngestMount(listener)
    createBackendApp({ ...options, token, projectRoot, mount: listener })
  } catch (error) {
    detachIngestMount()
    await listener.release()
    throw error
  }

  return {
    host,
    port: listener.port,
    url: `http://${host}:${listener.port}`,
    close: async () => {
      detachIngestMount()
      resetAgentSessions()
      try {
        await listener.release()
      } finally {
        closeSqlite()
      }
    },
  }
}
