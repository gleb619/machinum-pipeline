/**
 * Long-lived browser-translation worker (`mt-browser-translate`).
 *
 * Implementation lives in `./browser-translate-server/`; this module keeps the historical import
 * path and export surface.
 */
export { parseBrowserTranslateServerArgs } from './browser-translate-server/args.js'
export { runBrowserTranslateServerCli } from './browser-translate-server/cli.js'
export { startBrowserTranslateServer } from './browser-translate-server/server.js'
export type {
  BrowserTranslateServer,
  BrowserTranslateServerArgs,
  BrowserTranslateServerOptions,
  BrowserTranslateServerStats,
} from './browser-translate-server/types.js'
