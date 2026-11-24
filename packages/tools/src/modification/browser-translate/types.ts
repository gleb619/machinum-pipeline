import type { Server } from 'node:http'
import type { TranslateOutput } from '../../core/translate-text.js'

// Types of the browser-backed translation engine.

export interface BrowserTranslateInput {
  text: string
  sourceLang?: string
  targetLang?: string
}

export interface BrowserTranslateOutput extends TranslateOutput {
  translatedText: string
  engine: 'google-endpoint'
  model: 'google-translate-web'
  ms: number
}

export interface BrowserTranslateOptions {
  targetLang?: string
  chromePath?: string
  headless?: boolean
  timeoutMs?: number
  concurrency?: number
  /** Test/custom injection; bypasses Chrome entirely. */
  engine?: BrowserTranslateEngine
  /** Remote worker URL; falls back to `MT_BROWSER_TRANSLATE_URL`. */
  remoteUrl?: string
  /** Remote bearer token; falls back to `MT_BROWSER_TRANSLATE_TOKEN`. */
  remoteToken?: string
  /** Extra attempts for retryable remote failures (default 2). */
  remoteRetries?: number
}

export interface RemoteBrowserTranslateEngineOptions {
  url: string
  token?: string
  timeoutMs?: number
  retries?: number
  cache?: boolean
  fetch?: typeof fetch
}

export interface BrowserTranslateEngine {
  transport?: 'local' | 'remote'
  endpoint?: string
  translate(
    input: Required<Pick<BrowserTranslateInput, 'text'>> & {
      sourceLang?: string
      targetLang: string
    },
  ): Promise<string>
  close?(): Promise<void>
}

export interface BrowserTranslateVariable {
  engine: 'google-endpoint'
  model: 'google-translate-web'
  ms: number
  targetLang: string
  sourceLang: string
  transport: 'local' | 'remote'
  endpoint?: string
}

export interface TranslationChunk {
  leading: string
  text: string
  trailing: string
}

export interface TranslateResult {
  output: BrowserTranslateOutput
  info: BrowserTranslateVariable
}

export interface PlaywrightPage {
  goto(
    url: string,
    options?: { waitUntil?: 'domcontentloaded'; timeout?: number },
  ): Promise<unknown>
  waitForFunction(pageFunction: () => boolean, options?: { timeout?: number }): Promise<unknown>
  evaluate<T>(pageFunction: () => T): Promise<T>
  close(): Promise<void>
}

export interface PlaywrightBrowser {
  newPage(): Promise<PlaywrightPage>
  on(event: 'disconnected', listener: () => void): void
  close(): Promise<void>
}

export interface PlaywrightModule {
  chromium: {
    launch(options: {
      headless: boolean
      executablePath: string
      args: string[]
    }): Promise<PlaywrightBrowser>
  }
}

export interface PageServer {
  server: Server
  url: string
}

export interface EngineSelection {
  engine: BrowserTranslateEngine
  transport: 'local' | 'remote'
  endpoint?: string
}
