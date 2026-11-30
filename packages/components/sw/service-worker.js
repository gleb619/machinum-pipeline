/// <reference lib="webworker" />

/**
 * Offline app-shell cache (T400). This file is a template: `vite.config.ts` replaces the version
 * string and the precache list from the Vite build manifest after `vite build`, then writes the
 * result to `dist/sw.js`. It never runs as-is.
 *
 * Every URL is resolved against the directory the worker was served from (`/mt/` behind the
 * gateway, `/` for the standalone binary), so the same build works with and without the prefix.
 */
const VERSION = '__MT_SW_VERSION__'
const PRECACHE = /* __MT_SW_PRECACHE__ */ []

const CACHE_PREFIX = 'mt-shell-'
const SHELL_CACHE = `${CACHE_PREFIX}${VERSION}`

/** `/mt/` for `<origin>/mt/sw.js`, `/` for `<origin>/sw.js`. */
const BASE = (() => {
  const path = self.location.pathname
  const cut = path.lastIndexOf('/')
  return cut === -1 ? '/' : path.slice(0, cut + 1)
})()

function absolute(entry) {
  return new URL(entry, new URL(BASE, self.location.origin)).toString()
}

/** `api/runs` for both `/api/runs` and `/mt/api/runs` (the gateway prefixes API calls too). */
function isApi(pathname) {
  const path = pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname.replace(/^\//, '')
  return path === 'api' || path.startsWith('api/')
}

/** Event streams and long polls must never be stored: replaying a cached SSE body is wrong. */
function isStreaming(url) {
  return /(^|\/)(events|signals|poll)$/.test(url.pathname) || url.searchParams.has('stream')
}

function isCacheable(response) {
  return response.ok && !response.headers.get('cache-control')?.includes('no-store')
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE)
  try {
    const response = await fetch(request)
    if (isCacheable(response)) await cache.put(request, response.clone())
    if (response.status >= 500) {
      const cached = await cache.match(request)
      if (cached) return cached
    }
    return response
  } catch (error) {
    const cached = await cache.match(request)
    if (cached) return cached
    throw error
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(SHELL_CACHE)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (isCacheable(response)) await cache.put(request, response.clone())
  return response
}

/** Deep SPA links (`/mt/p/demo/`) and the root both open the cached shell. */
async function navigation(request) {
  const cache = await caches.open(SHELL_CACHE)
  const exact = await cache.match(request)
  if (exact) return exact
  const shell = await cache.match(absolute('index.html'))
  if (shell) return shell
  return fetch(request)
}

self.addEventListener('install', (event) => {
  // No `skipWaiting`: a new build takes over after the old tabs close, so their lazy chunks keep
  // resolving from the cache version that is still active.
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE)
      await cache.addAll(PRECACHE.map(absolute))
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (isApi(url.pathname)) {
    if (isStreaming(url)) return
    event.respondWith(networkFirst(request))
    return
  }

  const inBase = url.pathname === BASE.slice(0, -1) || url.pathname.startsWith(BASE)
  if (!inBase) return
  if (request.mode === 'navigate') {
    event.respondWith(navigation(request))
    return
  }
  event.respondWith(cacheFirst(request))
})
