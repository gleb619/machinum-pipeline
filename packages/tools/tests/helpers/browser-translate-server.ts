import { connect } from 'node:net'
import type { Socket } from 'node:net'

import type { BrowserTranslateServer } from '../../src/modification/browser-translate-server.js'
import { startBrowserTranslateServer } from '../../src/modification/browser-translate-server.js'
import type { BrowserTranslateEngine } from '../../src/modification/browser-translate.js'

export interface EngineInput {
  text: string
  sourceLang?: string
  targetLang: string
}

export interface TestEngine extends BrowserTranslateEngine {
  calls: EngineInput[]
  readonly closeCount: number
}

export interface TranslateResult {
  translatedText: string
  engine: string
  model: string
  ms: number
  cached: boolean
}

export interface HealthResult {
  status: string
  engine: string
  cache: { entries: number; bytes: number; hits: number; misses: number }
  active: number
  queued: number
}

export interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

export function deferred<T>(): Deferred<T> {
  let resolve: (value: T | PromiseLike<T>) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve: (value: T) => resolve(value) }
}

export function makeEngine(
  translate: (input: EngineInput) => string | Promise<string>,
): TestEngine {
  const calls: EngineInput[] = []
  let closeCount = 0
  return {
    calls,
    get closeCount() {
      return closeCount
    },
    async translate(input) {
      calls.push({ ...input })
      return translate(input)
    },
    async close() {
      closeCount++
    },
  }
}

export async function start(
  engine: BrowserTranslateEngine,
  options: Partial<Parameters<typeof startBrowserTranslateServer>[0]> = {},
): Promise<BrowserTranslateServer> {
  return startBrowserTranslateServer({ port: 0, engine, ...options })
}

export async function postTranslate(
  server: BrowserTranslateServer,
  body: unknown,
  token?: string,
): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  return fetch(`${server.url}/translate`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

export async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T
}

export async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export interface RawResponse {
  status: number
  raw: string
}

export function rawPost(
  url: string,
  headers: Record<string, string>,
  body = '',
): Promise<RawResponse> {
  const parsed = new URL(url)
  return new Promise((resolve, reject) => {
    const socket = connect({ host: parsed.hostname, port: Number(parsed.port) })
    let raw = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error('rawPost timed out'))
    }, 2000)
    socket.setEncoding('utf8')
    socket.on('connect', () => {
      const lines = [
        'POST /translate HTTP/1.1',
        `Host: ${parsed.host}`,
        'Connection: close',
        ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
        '',
        '',
      ]
      socket.write(lines.join('\r\n') + body)
    })
    socket.on('data', (chunk) => {
      raw += chunk
    })
    socket.on('end', () => {
      clearTimeout(timer)
      const match = /^HTTP\/1\.1 (\d+)/.exec(raw)
      resolve({ status: match ? Number(match[1]) : 0, raw })
    })
    socket.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

export function startPartialUpload(url: string, declaredLength: number): Promise<Socket> {
  const parsed = new URL(url)
  return new Promise((resolve, reject) => {
    const socket = connect({ host: parsed.hostname, port: Number(parsed.port) })
    socket.once('error', reject)
    socket.once('connect', () => {
      socket.write(
        [
          'POST /translate HTTP/1.1',
          `Host: ${parsed.host}`,
          'Content-Type: application/json',
          `Content-Length: ${declaredLength}`,
          '',
          '{"text":',
        ].join('\r\n'),
      )
      resolve(socket)
    })
  })
}

export async function withCleanTokenEnv<T>(run: () => Promise<T> | T): Promise<T> {
  const previous = process.env.MT_BROWSER_TRANSLATE_TOKEN
  Reflect.deleteProperty(process.env, 'MT_BROWSER_TRANSLATE_TOKEN')
  try {
    return await run()
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, 'MT_BROWSER_TRANSLATE_TOKEN')
    else process.env.MT_BROWSER_TRANSLATE_TOKEN = previous
  }
}
