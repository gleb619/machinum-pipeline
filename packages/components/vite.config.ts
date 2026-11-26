import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

import { resolveHmrConfig, stripViteClientScript } from './src/lib/vite-hmr-config'

/**
 * Dev only: when the UI is served behind a path prefix (the tunnelstack `/mt`
 * gateway), the HMR WebSocket must use the same prefix. Vite builds its WS URL
 * as `posix.join(base, server.hmr.path)` and validates the upgrade request
 * against that exact pathname, so the gateway can forward the WS path
 * unchanged. `base` stays `/`: the gateway prefixes root-absolute module URLs
 * on the fly, which keeps `http://127.0.0.1:7820/` and production builds
 * (embedded in the Bun binary under `/assets`) untouched.
 *
 * `MT_UI_HMR=off` disables HMR entirely; `MT_UI_HMR_CLIENT_PORT` /
 * `MT_UI_HMR_PROTOCOL` point the client at a public tunnel endpoint. Tunnels
 * that cannot forward WS upgrades see dev-only connection errors either way.
 */

/**
 * Vite 6 still injects `/@vite/client` (which opens a WebSocket unconditionally)
 * when `server.hmr` is false, so remove the tag to make `MT_UI_HMR=off` silent.
 */
const noHmrClient: Plugin = {
  name: 'mt:no-hmr-client',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => stripViteClientScript(html),
  },
}

export default defineConfig(({ command }) => {
  const hmr = resolveHmrConfig(command, process.env)
  return {
    plugins: hmr === false ? [vue(), noHmrClient] : [vue()],
    server: {
      proxy: {
        '/api': 'http://localhost:3000',
      },
      ...(hmr !== undefined ? { hmr } : {}),
    },
  }
})
