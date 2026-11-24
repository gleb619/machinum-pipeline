import type { Server } from 'node:http'
import { positiveInteger } from '../../core/values.js'
import {
  browserError,
  closeServer,
  isClosedBrowserError,
  loadPlaywright,
  resolveChromePath,
  startPageServer,
} from './chrome.js'
import { DEFAULT_TIMEOUT_MS } from './constants.js'
import { buildTranslatePage } from './page.js'
import type {
  BrowserTranslateEngine,
  BrowserTranslateOptions,
  PlaywrightBrowser,
  PlaywrightPage,
} from './types.js'

// Headless Chrome engine backed by the local page and the Google Translate web endpoint.

/** Headless Chrome engine backed by a local page and the Google Translate web endpoint. */
export function createHeadlessGoogleEngine(
  options: BrowserTranslateOptions = {},
): BrowserTranslateEngine {
  const timeoutMs = positiveInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS)
  let browserPromise: Promise<PlaywrightBrowser> | undefined

  const launchBrowser = (): Promise<PlaywrightBrowser> => {
    const executablePath = resolveChromePath(options.chromePath)
    const playwright = loadPlaywright()
    const pending = playwright.chromium
      .launch({
        headless: options.headless ?? true,
        executablePath,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      })
      .then((browser) => {
        browser.on('disconnected', () => {
          if (browserPromise === pending) browserPromise = undefined
        })
        return browser
      })
    return pending
  }

  const getBrowser = (): Promise<PlaywrightBrowser> => {
    const current = browserPromise
    if (current) return current

    const pending = launchBrowser()
    browserPromise = pending
    pending.catch(() => {
      if (browserPromise === pending) browserPromise = undefined
    })
    return pending
  }

  return {
    transport: 'local',
    async translate(input): Promise<string> {
      let page: PlaywrightPage | undefined
      let server: Server | undefined

      try {
        const browser = await getBrowser()
        const html = buildTranslatePage(input)
        const started = await startPageServer(html)
        server = started.server

        page = await browser.newPage()
        await page.goto(started.url, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
        await page.waitForFunction(
          () => {
            const state = window as Window & {
              __MT_TRANSLATE_DONE__?: boolean
              __MT_TRANSLATE_ERROR__?: string
            }
            return state.__MT_TRANSLATE_DONE__ === true || Boolean(state.__MT_TRANSLATE_ERROR__)
          },
          { timeout: timeoutMs },
        )

        const state = await page.evaluate(() => {
          const current = window as Window & {
            __MT_TRANSLATE_DONE__?: boolean
            __MT_TRANSLATE_RESULT__?: string
            __MT_TRANSLATE_ERROR__?: string
          }
          return {
            done: current.__MT_TRANSLATE_DONE__ === true,
            result: current.__MT_TRANSLATE_RESULT__,
            error: current.__MT_TRANSLATE_ERROR__,
          }
        })

        if (state.error) throw new Error(`browser-translate: ${state.error}`)
        if (!state.done || typeof state.result !== 'string') {
          throw new Error('browser-translate: page returned no translation')
        }
        return state.result
      } catch (error) {
        if (isClosedBrowserError(error)) browserPromise = undefined
        throw browserError(error)
      } finally {
        if (page) {
          try {
            await page.close()
          } catch {
            // Closing a failed page must not mask the translation error.
          }
        }
        if (server) {
          try {
            await closeServer(server)
          } catch {
            // The server may already be closed after a navigation failure.
          }
        }
      }
    },

    async close(): Promise<void> {
      const pending = browserPromise
      browserPromise = undefined
      if (!pending) return
      let browser: PlaywrightBrowser
      try {
        browser = await pending
      } catch {
        return
      }
      await browser.close()
    },
  }
}
