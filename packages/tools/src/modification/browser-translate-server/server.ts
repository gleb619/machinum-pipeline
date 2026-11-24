import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { formatLogLine } from '@mt/core'
import { createLimiter } from '../../core/limiter.js'
import { createLruCache } from '../../core/lru-cache.js'
import { errorMessage, nonNegativeInteger, positiveInteger } from '../../core/values.js'
import { createHeadlessGoogleEngine } from '../browser-translate.js'
import {
  DEFAULT_CACHE_ENTRIES,
  DEFAULT_CACHE_MAX_BYTES,
  DEFAULT_CONCURRENCY,
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_QUEUE_LIMIT,
  MAX_BODY_BYTES,
  RETRY_AFTER_SECONDS,
} from './constants.js'
import {
  bearerToken,
  cacheKey,
  hostForUrl,
  isLoopbackHost,
  isTimeoutError,
  normalizeHost,
  parseTranslateBody,
  readBody,
  sendJson,
  tokenMatches,
} from './http.js'
import type {
  BrowserTranslateServer,
  BrowserTranslateServerOptions,
  BrowserTranslateServerStats,
  TranslateResponseBody,
} from './types.js'

/** Start a long-lived HTTP worker backed by one browser-translation engine. */
export async function startBrowserTranslateServer(
  options: BrowserTranslateServerOptions = {},
): Promise<BrowserTranslateServer> {
  const host = normalizeHost(options.host?.trim() || DEFAULT_HOST)
  const port = options.port === undefined ? DEFAULT_PORT : options.port
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`browser-translate server: invalid port ${port}`)
  }
  const token = options.token?.trim() || process.env.MT_BROWSER_TRANSLATE_TOKEN?.trim() || undefined
  if (!isLoopbackHost(host) && !token) {
    throw new Error(
      `browser-translate server: refusing to bind to ${host} without a token; set --token or MT_BROWSER_TRANSLATE_TOKEN`,
    )
  }

  const concurrency = positiveInteger(options.concurrency, DEFAULT_CONCURRENCY)
  const queueLimit = nonNegativeInteger(options.queueLimit, DEFAULT_QUEUE_LIMIT)
  const cacheEntries = nonNegativeInteger(options.cacheEntries, DEFAULT_CACHE_ENTRIES)
  const cacheMaxBytes = nonNegativeInteger(options.cacheMaxBytes, DEFAULT_CACHE_MAX_BYTES)
  const maxActiveUploads = concurrency + queueLimit
  const ownsEngine = options.engine === undefined
  const engine =
    options.engine ??
    createHeadlessGoogleEngine({
      chromePath: options.chromePath,
      headless: options.headless,
      timeoutMs: options.timeoutMs,
    })

  const stats: BrowserTranslateServerStats = {
    requests: 0,
    cacheHits: 0,
    cacheMisses: 0,
    active: 0,
    queued: 0,
  }
  const cache = createLruCache({ maxEntries: cacheEntries, maxBytes: cacheMaxBytes })
  const pending = new Set<Promise<void>>()
  let activeUploads = 0
  let closing = false
  let closePromise: Promise<void> | undefined

  const limiter = createLimiter({
    concurrency,
    queueLimit,
    onChange: (active, queued) => {
      stats.active = active
      stats.queued = queued
    },
  })

  const handleHealth = (response: ServerResponse): void => {
    sendJson(response, 200, {
      status: 'ok',
      engine: 'google-endpoint',
      cache: {
        entries: cache.size,
        bytes: cache.bytes,
        hits: stats.cacheHits,
        misses: stats.cacheMisses,
      },
      active: stats.active,
      queued: stats.queued,
    })
  }

  const handleTranslate = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    stats.requests++
    if (token) {
      const given = bearerToken(request)
      if (!given || !tokenMatches(given, token)) {
        sendJson(response, 401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' })
        return
      }
    }
    if (closing) {
      sendJson(response, 503, { error: 'Server is shutting down' }, { 'Retry-After': '1' })
      return
    }

    if (activeUploads >= maxActiveUploads) {
      sendJson(
        response,
        429,
        { error: 'Too many uploads in flight' },
        { 'Retry-After': String(RETRY_AFTER_SECONDS) },
      )
      return
    }

    activeUploads++
    let bodyRead: { tooLarge: boolean; body: string } | undefined
    try {
      const declaredLength = request.headers['content-length']
      if (typeof declaredLength === 'string') {
        const declared = Number(declaredLength)
        if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
          response.once('finish', () => request.destroy())
          sendJson(response, 413, { error: 'Payload too large' }, { Connection: 'close' })
          return
        }
      }
      bodyRead = await readBody(request)
    } finally {
      activeUploads--
    }
    if (!bodyRead) return
    if (bodyRead.tooLarge) {
      sendJson(response, 413, { error: 'Payload too large' })
      return
    }

    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(bodyRead.body) as unknown
    } catch {
      sendJson(response, 400, { error: 'Invalid JSON' })
      return
    }

    const body = parseTranslateBody(parsedJson)
    if (typeof body === 'string') {
      sendJson(response, 400, { error: body })
      return
    }

    const key = cacheKey(body)
    if (body.cache !== false) {
      const cached = cache.get(key)
      if (cached !== undefined) {
        stats.cacheHits++
        const hit: TranslateResponseBody = {
          translatedText: cached,
          engine: 'google-endpoint',
          model: 'google-translate-web',
          ms: 0,
          cached: true,
        }
        sendJson(response, 200, hit)
        return
      }
    }
    stats.cacheMisses++

    const admitted = await limiter.acquire()
    if (!admitted) {
      sendJson(
        response,
        429,
        { error: 'Translate queue full' },
        { 'Retry-After': String(RETRY_AFTER_SECONDS) },
      )
      return
    }

    try {
      const started = performance.now()
      let translatedText: string
      try {
        translatedText = await engine.translate({
          text: body.text,
          sourceLang: body.sourceLang ?? 'auto',
          targetLang: body.targetLang,
        })
      } catch (error) {
        const status = isTimeoutError(error) ? 504 : 502
        const prefix = status === 504 ? 'Translation timed out' : 'Translation failed'
        sendJson(response, status, { error: `${prefix}: ${errorMessage(error)}` })
        return
      }
      if (translatedText.trim() === '') {
        sendJson(response, 502, { error: 'Translation returned empty text' })
        return
      }

      const ms = Math.max(0, Math.round(performance.now() - started))
      cache.set(key, translatedText)
      const result: TranslateResponseBody = {
        translatedText,
        engine: 'google-endpoint',
        model: 'google-translate-web',
        ms,
        cached: false,
      }
      sendJson(response, 200, result)
    } finally {
      limiter.release()
    }
  }

  const handleRequest = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    const method = request.method ?? 'GET'
    const pathname = (request.url ?? '').split('?')[0] ?? ''

    if (method === 'GET' && pathname === '/health') {
      handleHealth(response)
      return
    }
    if (method === 'POST' && pathname === '/translate') {
      await handleTranslate(request, response)
      return
    }
    sendJson(response, 404, { error: 'Not found' })
  }

  const httpServer: Server = createServer((request, response) => {
    const operation = handleRequest(request, response).catch((error: unknown) => {
      sendJson(response, 500, { error: `Internal server error: ${errorMessage(error)}` })
    })
    pending.add(operation)
    void operation.finally(() => {
      pending.delete(operation)
    })
  })

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        httpServer.off('listening', onListening)
        reject(error)
      }
      const onListening = (): void => {
        httpServer.off('error', onError)
        resolve()
      }
      httpServer.once('error', onError)
      httpServer.once('listening', onListening)
      httpServer.listen(port, host)
    })
  } catch (error) {
    if (!options.engine) {
      try {
        await engine.close?.()
      } catch {
        // Preserve the original listen error.
      }
    }
    throw error
  }

  const address = httpServer.address()
  if (!address || typeof address === 'string') {
    httpServer.close()
    throw new Error('browser-translate server: failed to resolve the listening address')
  }
  const addressInfo: AddressInfo = address
  const url = `http://${hostForUrl(host)}:${addressInfo.port}`
  options.log?.(formatLogLine('info', `mt-browser-translate listening on ${url}`))

  const close = (): Promise<void> => {
    if (closePromise) return closePromise
    closing = true
    closePromise = (async () => {
      const stopped = new Promise<void>((resolve) => {
        httpServer.close(() => resolve())
      })

      await Promise.allSettled([...pending])
      try {
        if (ownsEngine) await engine.close?.()
      } finally {
        httpServer.closeAllConnections()
        await stopped
      }
    })()
    return closePromise
  }

  return {
    url,
    host,
    port: addressInfo.port,
    stats,
    close,
  }
}
