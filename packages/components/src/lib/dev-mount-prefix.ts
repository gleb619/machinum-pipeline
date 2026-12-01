/**
 * Dev-server mount prefix (T513).
 *
 * Production stays at base `/`: the tunnelstack `/mt` gateway prefixes root-absolute URLs on the
 * way out and strips `/mt` again before proxying. Vite dev has no such gateway in front when it
 * is probed directly (`:7820/mt/...`), so every prefixed request would fall through to the SPA
 * document. The dev plugin rewrites the request URL instead: same build, same base, but
 * `/mt/manifest.webmanifest` answers the manifest rather than `index.html`.
 *
 * WebSocket upgrades are left alone: Vite validates the HMR path against `MT_UI_HMR_PATH`
 * (`/mt/`), so rewriting it would make the handshake fail.
 */

export const MOUNT_PREFIX = '/mt'

/**
 * Strip the mount prefix from a dev-server request URL. Paths outside the prefix and
 * `/mtx/...`-style near misses stay untouched; `upgrade` marks an HMR WebSocket handshake.
 */
export function stripMountPrefix(url: string, upgrade = false): string {
  if (upgrade) return url
  if (url === MOUNT_PREFIX) return '/'
  if (url.startsWith(`${MOUNT_PREFIX}/`)) return url.slice(MOUNT_PREFIX.length)
  if (url.startsWith(`${MOUNT_PREFIX}?`)) return `/${url.slice(MOUNT_PREFIX.length)}`
  return url
}
