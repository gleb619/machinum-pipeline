import type { BrowserTranslateEngine } from '../browser-translate.js'

// Public shapes of the browser-translation worker.

export interface BrowserTranslateServerStats {
  requests: number
  cacheHits: number
  cacheMisses: number
  active: number
  queued: number
}

export interface BrowserTranslateServerOptions {
  host?: string
  port?: number
  token?: string
  chromePath?: string
  headless?: boolean
  timeoutMs?: number
  concurrency?: number
  queueLimit?: number
  cacheEntries?: number
  cacheMaxBytes?: number
  engine?: BrowserTranslateEngine
  log?: (line: string) => void
}

export interface BrowserTranslateServer {
  readonly url: string
  readonly host: string
  readonly port: number
  readonly stats: BrowserTranslateServerStats
  close(): Promise<void>
}

export interface BrowserTranslateServerArgs {
  host: string
  port: number
  token?: string
  tokenFile?: string
  chromePath?: string
  headless: boolean
  concurrency: number
  queueLimit: number
  cacheEntries: number
  cacheMaxBytes: number
  help: boolean
  version: boolean
}

export interface TranslateRequestBody {
  text: string
  sourceLang?: string
  targetLang: string
  cache?: boolean
}

export interface TranslateResponseBody {
  translatedText: string
  engine: 'google-endpoint'
  model: 'google-translate-web'
  ms: number
  cached: boolean
}

export type JsonRecord = Record<string, unknown>
