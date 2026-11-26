/**
 * Dev-only HMR overrides for `vite.config.ts`.
 *
 * Behind a tunnel (tunnelstack `/mt/`, Cloudflare) the gateway may not forward
 * the WebSocket upgrade, or the browser must dial a public port/protocol
 * instead of Vite's own. Vite cannot fall back to SSE, so the only choices are
 * an explicit endpoint or turning HMR off. The production build has no HMR
 * client at all, hence all overrides are ignored unless the command is `serve`.
 */

export interface HmrOverrides {
  path?: string
  clientPort?: number
  protocol?: 'ws' | 'wss'
}

/** `false` disables HMR (`server.hmr = false`); `undefined` keeps the Vite default. */
export type HmrConfig = HmrOverrides | false | undefined

const OFF_VALUES = new Set(['off', '0', 'false', 'no'])

function nonEmpty(raw: string | undefined): string | undefined {
  const value = raw?.trim()
  return value ? value : undefined
}

function parseClientPort(raw: string | undefined): number | undefined {
  const value = nonEmpty(raw)
  if (value === undefined) return undefined
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`MT_UI_HMR_CLIENT_PORT must be an integer 1-65535, got '${raw}'`)
  }
  return port
}

function parseProtocol(raw: string | undefined): 'ws' | 'wss' | undefined {
  const value = nonEmpty(raw)?.toLowerCase()
  if (value === undefined) return undefined
  if (value !== 'ws' && value !== 'wss') {
    throw new Error(`MT_UI_HMR_PROTOCOL must be 'ws' or 'wss', got '${raw}'`)
  }
  return value
}

/**
 * Resolve the `server.hmr` value from the environment. Pure: pass the Vite
 * command and env explicitly so tests need no globals.
 */
export function resolveHmrConfig(
  command: 'build' | 'serve',
  env: Record<string, string | undefined>,
): HmrConfig {
  if (command !== 'serve') return undefined

  const mode = nonEmpty(env.MT_UI_HMR)?.toLowerCase()
  if (mode !== undefined && OFF_VALUES.has(mode)) return false

  const path = nonEmpty(env.MT_UI_HMR_PATH)
  const clientPort = parseClientPort(env.MT_UI_HMR_CLIENT_PORT)
  const protocol = parseProtocol(env.MT_UI_HMR_PROTOCOL)

  if (path === undefined && clientPort === undefined && protocol === undefined) return undefined
  return {
    ...(path !== undefined ? { path } : {}),
    ...(clientPort !== undefined ? { clientPort } : {}),
    ...(protocol !== undefined ? { protocol } : {}),
  }
}

const VITE_CLIENT_SCRIPT_RE =
  /[ \t]*<script\b[^>]*\bsrc="[^"]*@vite\/client"[^>]*><\/script>\r?\n?/g

/**
 * Remove the `/@vite/client` script tag Vite injects into the dev HTML.
 *
 * Vite 6 keeps injecting the client (and the client opens a WebSocket
 * unconditionally) even with `server.hmr = false`, so disabling HMR alone
 * still produces connection errors behind a tunnel. The app never imports
 * `import.meta.hot`, so dropping the script removes the only WS attempt.
 */
export function stripViteClientScript(html: string): string {
  return html.replace(VITE_CLIENT_SCRIPT_RE, '')
}
