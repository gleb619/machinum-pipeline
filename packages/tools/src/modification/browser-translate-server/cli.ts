import { formatLogLine } from '@mt/core'
import { errorMessage } from '../../core/values.js'
import { USAGE, parseBrowserTranslateServerArgs } from './args.js'
import { SERVER_VERSION } from './constants.js'
import { startBrowserTranslateServer } from './server.js'
import type { BrowserTranslateServer } from './types.js'

/** Run the worker CLI. Help/version print and return; otherwise the process stays alive. */
export async function runBrowserTranslateServerCli(
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  const args = parseBrowserTranslateServerArgs(argv)
  if (args.help) {
    console.log(USAGE)
    return
  }
  if (args.version) {
    console.log(`mt-browser-translate ${SERVER_VERSION}`)
    return
  }

  let server: BrowserTranslateServer | undefined
  let shuttingDown = false
  let closeStarted = false
  const closeAndExit = (started: BrowserTranslateServer): void => {
    if (closeStarted) return
    closeStarted = true
    started.close().then(
      () => process.exit(0),
      (error: unknown) => {
        const message = errorMessage(error)
        console.error(formatLogLine('error', `mt-browser-translate shutdown failed: ${message}`))
        process.exit(1)
      },
    )
  }
  const shutdown = (): void => {
    if (shuttingDown) return
    shuttingDown = true
    if (server) closeAndExit(server)
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)

  try {
    server = await startBrowserTranslateServer({
      host: args.host,
      port: args.port,
      token: args.token,
      chromePath: args.chromePath,
      headless: args.headless,
      concurrency: args.concurrency,
      queueLimit: args.queueLimit,
      cacheEntries: args.cacheEntries,
      cacheMaxBytes: args.cacheMaxBytes,
      log: (line) => console.log(line),
    })
  } catch (error) {
    process.off('SIGINT', shutdown)
    process.off('SIGTERM', shutdown)
    throw error
  }

  if (shuttingDown && server) closeAndExit(server)
}
