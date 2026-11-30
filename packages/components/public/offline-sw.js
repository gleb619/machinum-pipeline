/**
 * Offline shell for the admin UI (T398).
 *
 * Scope-safe by construction: every path is derived from the worker's own URL, so one file serves
 * the app at / (mt serve, single-file binary) and behind a path prefix (/mt/). The api/ tree is
 * live data (runs, SSE, files) and is never intercepted or cached.
 *
 * The name is `offline-sw.js`, not `sw.js`: the tunnelstack `/mt` gateway answers 404 for the
 * upstream path /sw.js (tunnelstack `projects/mt/mt_gateway.py`), which would leave the app
 * uninstallable behind the prefix.
 */

const CACHE = 'mt-shell-v1'
const BASE = new URL('./', self.location).pathname

/** `index.html` is cached under its real path so an offline navigation can match it. */
const SHELL = [
  `${BASE}index.html`,
  `${BASE}manifest.webmanifest`,
  `${BASE}icons/icon.svg`,
  `${BASE}icons/icon-192.png`,
  `${BASE}icons/icon-512.png`,
  `${BASE}icons/icon-maskable-512.png`,
]

/** Vite names build chunks with a content hash, so a cache hit is always the right bytes. */
const IMMUTABLE = `${BASE}assets/`
const API = `${BASE}api/`

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (!url.pathname.startsWith(BASE)) return
  if (url.pathname.startsWith(API)) return

  if (request.mode === 'navigate') {
    event.respondWith(navigation(request))
  } else if (url.pathname.startsWith(IMMUTABLE)) {
    event.respondWith(cacheFirst(request))
  } else {
    event.respondWith(networkFirst(request))
  }
})

/**
 * Caches the shell, then every asset the document itself references. Vite emits the entry chunk,
 * its CSS and its modulepreloaded chunks into index.html, so this covers the whole boot graph: the
 * first visit loads before this worker controls the page, and the next offline load still mounts
 * the app. A dead entry must not abort the install, so every add is settled, not awaited.
 */
async function precache() {
  const cache = await caches.open(CACHE)
  await Promise.allSettled(SHELL.map((url) => cache.add(url)))
  const entry = await cache.match(`${BASE}index.html`)
  const html = entry ? await entry.text() : ''
  const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((ref) => ref?.startsWith(BASE) && !ref.startsWith(API))
  await Promise.allSettled(refs.map((url) => cache.add(url)))
}

/**
 * Navigations go to the network first: a redeployed `index.html` references new hashed chunks, and
 * a masked stale shell would boot chunks that no longer exist. Offline serves the cached shell.
 */
async function navigation(request) {
  let response
  try {
    response = await fetch(request)
  } catch (error) {
    return shellFallback(error)
  }
  // A stopped upstream behind a tunnel answers 502, which fetch resolves rather than rejects;
  // the cached shell is the honest answer there too.
  if (response.status >= 500) return shellFallback()
  await store(request, response)
  return response
}

/** With no cached shell the failure must stay visible, so rethrow or answer 503. */
async function shellFallback(error) {
  const shell = await caches.match(`${BASE}index.html`)
  if (shell) return shell
  if (error) throw error
  return new Response('Offline', { status: 503, headers: { 'content-type': 'text/plain' } })
}

async function cacheFirst(request) {
  const hit = await caches.match(request)
  if (hit) return hit
  const response = await fetch(request)
  await store(request, response)
  return response
}

async function networkFirst(request) {
  let response
  try {
    response = await fetch(request)
  } catch (error) {
    const hit = await caches.match(request)
    if (hit) return hit
    throw error
  }
  // Same reasoning as navigation(), for the manifest and the icons: a 5xx is the tunnel's error
  // page, not an answer about this file. A 404 stays a 404 so a removed file never looks present.
  if (response.status >= 500) {
    const hit = await caches.match(request)
    if (hit) return hit
  }
  await store(request, response)
  return response
}

/** Only same-origin successes are worth keeping; `request` keys the entry. */
async function store(request, response) {
  if (!response || !response.ok || response.type !== 'basic') return
  const cache = await caches.open(CACHE)
  await cache.put(request, response.clone())
}
