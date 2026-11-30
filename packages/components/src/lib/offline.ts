/**
 * Offline app-shell registration (T400).
 *
 * The generated `sw.js` lives next to `index.html`, so its base is whatever prefix the UI is served
 * from (`/mt/` behind the gateway, `/` for the standalone binary). Registration is production-only:
 * Vite dev keeps HMR and the service worker would cache module URLs.
 */

export interface ServiceWorkerContainerLike {
  register(scriptUrl: string, options?: { scope?: string }): Promise<unknown>
}

export interface RegisterAppShellOptions {
  /** Built entry URL; defaults to `import.meta.url` (`<base>assets/index-<hash>.js`). */
  moduleUrl?: string
  /** Overrides `import.meta.env.PROD`; tests pass both explicitly. */
  prod?: boolean
  /** Service-worker container; defaults to `navigator.serviceWorker`. */
  container?: ServiceWorkerContainerLike
}

/**
 * Base path of the built UI from the entry module URL: `<base>assets/index-*.js` and the dev
 * `<base>src/main.ts` both resolve to `<base>`. Unknown layouts fall back to one directory up.
 */
export function serviceWorkerBase(moduleUrl: string): string {
  const { pathname } = new URL(moduleUrl)
  for (const marker of ['/assets/', '/src/']) {
    const index = pathname.lastIndexOf(marker)
    if (index !== -1) return pathname.slice(0, index + 1)
  }
  return new URL('./', new URL(moduleUrl)).pathname
}

/** Script URL for the worker; the scope is the origin root so `/api/*` GETs are coverable too. */
export function serviceWorkerUrl(base: string): string {
  return `${base}sw.js`
}

/** Register the app-shell worker in production; a failed registration leaves the UI online-only. */
export function registerAppShell(options: RegisterAppShellOptions = {}): void {
  if (!(options.prod ?? import.meta.env.PROD)) return
  const container =
    options.container ?? (typeof navigator === 'undefined' ? undefined : navigator.serviceWorker)
  if (container === undefined) return
  const base = serviceWorkerBase(options.moduleUrl ?? import.meta.url)
  void container.register(serviceWorkerUrl(base), { scope: '/' }).catch(() => undefined)
}
