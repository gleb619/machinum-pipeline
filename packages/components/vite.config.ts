import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

/**
 * Dev only: when the UI is served behind a path prefix (the tunnelstack `/mt`
 * gateway), the HMR WebSocket must use the same prefix. Vite builds its WS URL
 * as `posix.join(base, server.hmr.path)` and validates the upgrade request
 * against that exact pathname, so the gateway can forward the WS path
 * unchanged. `base` stays `/`: the gateway prefixes root-absolute module URLs
 * on the fly, which keeps `http://127.0.0.1:7820/` and production builds
 * (embedded in the Bun binary under `/assets`) untouched.
 */
export default defineConfig(({ command }) => {
  const hmrPath = command === 'serve' ? process.env.MT_UI_HMR_PATH : undefined
  return {
    plugins: [vue()],
    server: {
      proxy: {
        '/api': 'http://localhost:3000',
      },
      ...(hmrPath ? { hmr: { path: hmrPath } } : {}),
    },
  }
})
