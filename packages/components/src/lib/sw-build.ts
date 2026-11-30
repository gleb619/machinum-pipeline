/**
 * Build-time helpers for the offline service worker (T400).
 *
 * `vite.config.ts` calls these after the bundle is written: `collectPrecache()` turns the Vite
 * manifest plus emitted files into the precache list, `cacheVersion()` derives the versioned cache
 * name from the build, and `renderServiceWorker()` fills the template in `../../sw/service-worker.js`.
 * Pure on purpose so the logic is covered without running a browser.
 */

import { createHash } from 'node:crypto'

/** The subset of a Vite manifest entry the precache list needs. */
export interface ManifestChunk {
  file?: string
  css?: string[]
  assets?: string[]
}

export type ViteManifest = Record<string, ManifestChunk>

/** Files worth keeping offline: scripts, styles, fonts and image assets. */
const PRECACHE_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.css',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.svg',
  '.png',
  '.webp',
  '.ico',
])

function extensionOf(path: string): string {
  const slash = path.lastIndexOf('/')
  const dot = path.lastIndexOf('.')
  return dot > slash ? path.slice(dot).toLowerCase() : ''
}

function normalize(path: string): string {
  return path.replace(/^\/+/, '')
}

/**
 * Build the precache list for the rendered worker. The empty string is the scope root (`/mt/`);
 * `index.html` is the navigation fallback. Manifest chunks cover the entry graph (JS/CSS plus
 * fonts they reference); the directory sweep catches worker chunks, which Vite does not list.
 */
export function collectPrecache(
  manifest: ViteManifest,
  files: readonly string[],
): readonly string[] {
  const available = new Set(files.map(normalize))
  const wanted = new Set<string>([''])

  if (available.has('index.html')) wanted.add('index.html')

  for (const chunk of Object.values(manifest)) {
    for (const entry of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) {
      if (entry === undefined) continue
      const path = normalize(entry)
      if (available.has(path) && PRECACHE_EXTENSIONS.has(extensionOf(path))) wanted.add(path)
    }
  }

  for (const path of available) {
    if (path.startsWith('assets/') && PRECACHE_EXTENSIONS.has(extensionOf(path))) wanted.add(path)
  }

  return [...wanted].sort((a, b) => {
    // Keep '' first, then index.html, then the hashed assets in a stable order.
    if (a === '') return -1
    if (b === '') return 1
    if (a === 'index.html') return -1
    if (b === 'index.html') return 1
    return a < b ? -1 : a > b ? 1 : 0
  })
}

/** Short content hash used as the cache version (`mt-shell-<version>`). */
export function cacheVersion(parts: readonly string[]): string {
  const hash = createHash('sha256')
  for (const part of parts) hash.update(part).update('\0')
  return hash.digest('hex').slice(0, 12)
}

export interface ServiceWorkerRenderOptions {
  version: string
  precache: readonly string[]
}

/** Replace the template markers; throws when a marker is missing (template drifted). */
export function renderServiceWorker(template: string, options: ServiceWorkerRenderOptions): string {
  if (!/^[0-9a-f]{8,}$/.test(options.version)) {
    throw new Error(`service worker version must be a hex hash, got "${options.version}"`)
  }
  const precacheMarker = /\/\* __MT_SW_PRECACHE__ \*\/ \[\]/
  if (!template.includes("'__MT_SW_VERSION__'") || !precacheMarker.test(template)) {
    throw new Error('service worker template markers are missing')
  }
  return template
    .replace("'__MT_SW_VERSION__'", JSON.stringify(options.version))
    .replace(precacheMarker, JSON.stringify(options.precache))
}
