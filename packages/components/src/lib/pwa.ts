/**
 * PWA shell wiring (T398).
 *
 * `manifest.webmanifest`, `offline-sw.js` and `icons/` are static assets in `public/`. The manifest
 * reaches the browser behind the tunnelstack `/mt` gateway because that gateway prefixes
 * root-absolute `href`/`src` in HTML and `start_url`/`scope`/`src` in the manifest. The service
 * worker cannot use that route: its URL is built by a script, and the gateway's JS rewrite only
 * knows `/sw.js` — a path it then refuses to serve — so both the URL and the scope come from the
 * mount prefix the page actually lives under.
 *
 * `location.pathname` is read raw, never `window.location.pathname`: the gateway rewrites
 * `window.location.pathname` into a prefix-free path for the SPA router, which would hide `/mt/`.
 */

import { projectPathPrefix } from './project'

/** Worker file name; see the header for why it is not `sw.js`. */
export const SERVICE_WORKER_FILE = 'offline-sw.js'

export interface ServiceWorkerTarget {
  scriptURL: string
  scope: string
}

/**
 * Worker target for a document path, or `null` when the worker must not be registered:
 * `/` → `/offline-sw.js` + `/`, `/mt/p/demo/` → `/mt/offline-sw.js` + `/mt/`.
 * Dev (`import.meta.env.PROD` false) returns `null` so HMR never runs against a cached shell.
 */
export function serviceWorkerRegistration(
  pathname: string,
  production: boolean = import.meta.env.PROD,
): ServiceWorkerTarget | null {
  if (!production) return null
  const scope = projectPathPrefix(pathname)
  return { scriptURL: `${scope}${SERVICE_WORKER_FILE}`, scope }
}

/** Best effort: a failed registration leaves the app running as an ordinary website. */
export function registerServiceWorker(pathname: string = location.pathname): void {
  const target = serviceWorkerRegistration(pathname)
  if (target === null) return
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  void navigator.serviceWorker.register(target.scriptURL, { scope: target.scope }).catch(() => {})
}
