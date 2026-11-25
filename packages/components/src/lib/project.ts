/**
 * Optional project selector support (docs/plans/ui-chrome-followups.md).
 *
 * The selected project is a path segment before the fragment: `/mt/p/<id>/#/pipelines`.
 * The path is cosmetic for routing (the SPA still boots from `index.html`); every request
 * carries the id as the `x-mt-project` header and the server maps it to a sibling project
 * root. Without a segment the server keeps `MT_PROJECT_ROOT`.
 *
 * Selecting a project reloads the SPA so tabs, editor buffers and every loaded store start
 * from the new root instead of leaking state across projects.
 */

import { PROJECT_HEADER } from './projects-api'

const SEGMENT = 'p'

/** Project id from a pathname (`/mt/p/demo/` → `demo`), or `null` for the default root. */
export function projectFromPath(pathname: string): string | null {
  const segments = pathname.split('/').filter((segment) => segment.length > 0)
  const index = segments.indexOf(SEGMENT)
  if (index === -1) return null
  const raw = segments[index + 1]
  if (raw === undefined) return null
  try {
    const decoded = decodeURIComponent(raw)
    return decoded.length > 0 ? decoded : null
  } catch {
    return null
  }
}

/** Everything before the project segment, with a trailing slash (`/mt/`, `/`). */
export function projectPathPrefix(pathname: string): string {
  const segments = pathname.split('/').filter((segment) => segment.length > 0)
  const index = segments.indexOf(SEGMENT)
  const kept = index === -1 ? segments : segments.slice(0, index)
  return `/${kept.length > 0 ? `${kept.join('/')}/` : ''}`
}

/** Absolute path for a project; `null` returns to the default root at the same base prefix. */
export function projectPath(id: string | null, pathname: string = location.pathname): string {
  const prefix = projectPathPrefix(pathname)
  if (id === null || id.length === 0) return prefix
  return `${prefix}${SEGMENT}/${encodeURIComponent(id)}/`
}

let activeProject: string | null = null

/** The id mirrored into every request header; `null` means `MT_PROJECT_ROOT`. */
export function activeProjectId(): string | null {
  return activeProject
}

export function setActiveProject(id: string | null): void {
  activeProject = id !== null && id.length > 0 ? id : null
}

const HEADER_INSTALLED = Symbol.for('mt.project-header')

interface InstallableWindow {
  fetch: typeof fetch
  [HEADER_INSTALLED]?: true
}

function withProjectHeader(init?: RequestInit): RequestInit {
  if (activeProject === null) return init ?? {}
  const headers = new Headers(init?.headers)
  headers.set(PROJECT_HEADER, activeProject)
  return { ...init, headers }
}

/**
 * Wrap `window.fetch` once so every existing API module keeps working unchanged. Idempotent
 * across HMR reloads via a `Symbol.for` flag on `window`.
 */
export function installProjectHeader(): void {
  if (typeof window === 'undefined') return
  const target = window as unknown as InstallableWindow
  if (target[HEADER_INSTALLED]) return
  const original = target.fetch.bind(target)
  target.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    original(input, withProjectHeader(init))) as typeof fetch
  target[HEADER_INSTALLED] = true
}

/** Reload the SPA under another project (`null` = default root). */
export function navigateToProject(id: string | null): void {
  const target = `${projectPath(id, location.pathname)}${location.search}${location.hash}`
  location.assign(target)
}
