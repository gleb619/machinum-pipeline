import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

import { stripMountPrefix } from './src/lib/dev-mount-prefix'
import {
  type ViteManifest,
  cacheVersion,
  collectPrecache,
  renderServiceWorker,
} from './src/lib/sw-build'
import { resolveHmrConfig, stripViteClientScript } from './src/lib/vite-hmr-config'

/**
 * Dev only: when the UI is served behind a path prefix (the tunnelstack `/mt`
 * gateway), the HMR WebSocket must use the same prefix. Vite builds its WS URL
 * as `posix.join(base, server.hmr.path)` and validates the upgrade request
 * against that exact pathname, so the gateway can forward the WS path
 * unchanged. `base` stays `/`: the gateway prefixes root-absolute module URLs
 * on the fly, which keeps `http://127.0.0.1:7820/` and production builds
 * (bundled in the Bun binary under `/assets`) untouched.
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

/**
 * Serve the dev server under the tunnel mount prefix too (`:7820/mt/...`). The production
 * gateway strips `/mt` before proxying, so this only matters for a direct probe of Vite;
 * HMR upgrades keep the prefixed path Vite validates `MT_UI_HMR_PATH` against.
 */
const devMountPrefix: Plugin = {
  name: 'mt:dev-mount-prefix',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const url = req.url
      if (url !== undefined) {
        const stripped = stripMountPrefix(url, req.headers.upgrade !== undefined)
        if (stripped !== url) req.url = stripped
      }
      next()
    })
  },
}

const packageRoot = fileURLToPath(new URL('.', import.meta.url))

/** Relative POSIX paths of every file under `dir`, sorted for a deterministic build hash. */
function walk(dir: string, root = dir): string[] {
  const files: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) files.push(...walk(path, root))
    else files.push(relative(root, path).split(sep).join('/'))
  }
  return files.sort()
}

/**
 * Generate `dist/sw.js` after the bundle is written (T400). The precache list comes from Vite's
 * build manifest plus the emitted `assets/` directory, so the entry JS/CSS, fonts and Monaco worker
 * chunks are all covered; the cache version is a hash of that build.
 */
function offlineShell(): Plugin {
  let outDir = 'dist'
  return {
    name: 'mt:offline-shell',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      const dir = resolve(packageRoot, outDir)
      const template = readFileSync(join(packageRoot, 'sw', 'service-worker.js'), 'utf8')
      let manifestRaw = '{}'
      try {
        manifestRaw = readFileSync(join(dir, '.vite', 'manifest.json'), 'utf8')
      } catch {
        // The manifest is opt-in only through this config; an empty list is still a valid shell.
      }
      const files = walk(dir).filter((file) => !file.startsWith('.vite/') && file !== 'sw.js')
      const manifest = JSON.parse(manifestRaw) as ViteManifest
      const precache = collectPrecache(manifest, files)
      const indexHtml = files.includes('index.html')
        ? readFileSync(join(dir, 'index.html'), 'utf8')
        : ''
      const version = cacheVersion([manifestRaw, indexHtml, ...files])
      writeFileSync(join(dir, 'sw.js'), renderServiceWorker(template, { version, precache }))
    },
  }
}

/**
 * Replace both Monaco hosts with a placeholder in the webview build (layout.md §11.3). The glob
 * imports resolve to several path forms, so a `resolve.alias` entry misses some of them; a pre
 * `resolveId` hook catches every form.
 */
const webviewEditorPlugin: Plugin = {
  name: 'mt:webview-editor-placeholder',
  enforce: 'pre',
  resolveId(source) {
    if (/(^|[\\/])(PipelineCodeEditor|FileCodeViewer)\.vue$/.test(source)) {
      return resolve(packageRoot, 'src/host/webview-editor-placeholder.vue')
    }
    return null
  },
}

function webviewFileNames(assetInfo: { names?: readonly string[] }): string {
  const name = assetInfo.names?.[0] ?? ''
  return name.endsWith('.css') ? 'webview.css' : 'webview.[ext]'
}

export default defineConfig(({ command, mode }) => {
  const webview = command === 'build' && mode === 'webview'
  if (webview) {
    return {
      plugins: [webviewEditorPlugin, vue()],
      publicDir: false,
      build: {
        outDir: 'dist-webview',
        emptyOutDir: true,
        cssCodeSplit: false,
        manifest: false,
        rollupOptions: {
          input: resolve(packageRoot, 'src/webview.ts'),
          output: {
            inlineDynamicImports: true,
            entryFileNames: 'webview.js',
            chunkFileNames: 'webview-[name].js',
            assetFileNames: webviewFileNames,
          },
        },
      },
    }
  }

  const hmr = resolveHmrConfig(command, process.env)
  return {
    plugins:
      hmr === false
        ? [devMountPrefix, vue(), noHmrClient, offlineShell()]
        : [devMountPrefix, vue(), offlineShell()],
    build: {
      manifest: true,
    },
    // Relative JS/CSS asset URLs keep one build working at `/` (binary) and `/mt/` (gateway): the
    // Monaco `?worker` chunks and CSS fonts resolve against their chunk/stylesheet instead of a
    // hard-coded `/assets/` root that would escape the `/mt/` service-worker scope. The HTML entry
    // stays root-absolute, as before; the gateway prefixes it.
    experimental: {
      renderBuiltUrl: () => ({ relative: true }),
    },
    server: {
      proxy: {
        '/api': 'http://localhost:3000',
      },
      ...(hmr !== undefined ? { hmr } : {}),
    },
  }
})
