import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { LOOPBACK_HOSTS, MAX_BODY_BYTES } from './constants.js'
import type { JsonRecord, TranslateRequestBody } from './types.js'

// HTTP helpers: auth, host checks, body parsing and JSON responses.

export function tokenMatches(given: string, expected: string): boolean {
  const actual = Buffer.from(given, 'utf8')
  const wanted = Buffer.from(expected, 'utf8')
  const length = Math.max(actual.length, wanted.length)
  const paddedActual = Buffer.alloc(length)
  const paddedWanted = Buffer.alloc(length)
  actual.copy(paddedActual)
  wanted.copy(paddedWanted)
  return timingSafeEqual(paddedActual, paddedWanted) && actual.length === wanted.length
}

export function normalizeHost(host: string): string {
  return host.trim().replace(/^\[/, '').replace(/\]$/, '').toLowerCase()
}

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(normalizeHost(host))
}

export function hostForUrl(host: string): string {
  const normalized = normalizeHost(host)
  return normalized.includes(':') ? `[${normalized}]` : normalized
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseTranslateBody(value: unknown): TranslateRequestBody | string {
  if (!isRecord(value)) return 'request body must be a JSON object'

  const { text, sourceLang, targetLang, cache } = value
  if (typeof text !== 'string') return 'text must be a string'
  if (typeof targetLang !== 'string' || !targetLang.trim()) {
    return 'targetLang must be a non-empty string'
  }
  if (sourceLang !== undefined && typeof sourceLang !== 'string') {
    return 'sourceLang must be a string'
  }
  if (cache !== undefined && typeof cache !== 'boolean') {
    return 'cache must be a boolean'
  }

  return {
    text,
    targetLang: targetLang.trim(),
    ...(sourceLang !== undefined ? { sourceLang: sourceLang.trim() || 'auto' } : {}),
    ...(cache !== undefined ? { cache } : {}),
  }
}

export function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  if (response.writableEnded || response.destroyed) return
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

export async function readBody(
  request: IncomingMessage,
): Promise<{ tooLarge: boolean; body: string }> {
  const chunks: Buffer[] = []
  let bytes = 0
  let tooLarge = false

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (tooLarge || bytes > MAX_BODY_BYTES) {
      tooLarge = true
      continue
    }
    chunks.push(buffer)
  }

  return { tooLarge, body: tooLarge ? '' : Buffer.concat(chunks).toString('utf8') }
}

export function bearerToken(request: IncomingMessage): string | undefined {
  const header = request.headers.authorization
  if (typeof header !== 'string') return undefined
  const match = /^Bearer\s+(.+)$/i.exec(header)
  return match?.[1]?.trim() || undefined
}

export function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true
  return /timed?\s*out|timeout/i.test(error.message)
}

export function cacheKey(body: TranslateRequestBody): string {
  return JSON.stringify([body.sourceLang ?? 'auto', body.targetLang, body.text])
}
