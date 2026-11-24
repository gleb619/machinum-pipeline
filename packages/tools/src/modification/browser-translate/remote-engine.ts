import { fetchWithRetry } from '../../core/http-retry.js'
import { errorMessage, nonNegativeInteger, positiveInteger } from '../../core/values.js'
import { DEFAULT_REMOTE_RETRIES, DEFAULT_TIMEOUT_MS, REMOTE_RETRY_BASE_MS } from './constants.js'
import type { BrowserTranslateEngine, RemoteBrowserTranslateEngineOptions } from './types.js'

// Engine that POSTs translations to an `mt-browser-translate` worker.

function normalizeRemoteTranslateUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('browser-translate: remote URL is empty')

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`browser-translate: invalid remote URL ${redactUrlUserInfo(trimmed)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `browser-translate: remote URL must use http or https (${redactUrlUserInfo(trimmed)})`,
    )
  }
  if (parsed.username || parsed.password) {
    throw new Error(
      `browser-translate: remote URL must not include credentials (${redactUrlUserInfo(trimmed)})`,
    )
  }

  parsed.search = ''
  parsed.hash = ''
  const path = parsed.pathname.replace(/\/+$/, '')
  parsed.pathname = path.endsWith('/translate') ? path : `${path}/translate`
  return parsed.toString()
}

function redactUrlUserInfo(value: string): string {
  return value.replace(/\/\/[^/\s@]*@/g, '//[redacted]@').replace(/^[^/\s@]+@/, '[redacted]@')
}

/** Remote engine that POSTs translations to an `mt-browser-translate` worker. */
export function createRemoteGoogleEngine(
  options: RemoteBrowserTranslateEngineOptions,
): BrowserTranslateEngine {
  const endpoint = normalizeRemoteTranslateUrl(options.url)
  const timeoutMs = positiveInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS)
  const retries = nonNegativeInteger(options.retries, DEFAULT_REMOTE_RETRIES)
  const fetchImpl = options.fetch ?? globalThis.fetch
  const token = options.token?.trim()

  return {
    transport: 'remote',
    endpoint,
    async translate(input): Promise<string> {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (token) headers.Authorization = `Bearer ${token}`
      const payload = JSON.stringify({
        text: input.text,
        sourceLang: input.sourceLang ?? 'auto',
        targetLang: input.targetLang,
        ...(options.cache !== undefined ? { cache: options.cache } : {}),
      })

      const response = await fetchWithRetry(
        fetchImpl,
        endpoint,
        { method: 'POST', headers, body: payload },
        {
          attempts: retries + 1,
          baseDelayMs: REMOTE_RETRY_BASE_MS,
          signal: () => AbortSignal.timeout(timeoutMs),
          networkError: (attempts, error) =>
            `browser-translate: remote request failed after ${attempts} attempts: ${errorMessage(error)}`,
          statusError: (attempts, status) =>
            `browser-translate: remote translate failed after ${attempts} attempts: HTTP ${status}`,
        },
      )

      if (!response.ok) {
        throw new Error(
          `browser-translate: remote translate failed: HTTP ${response.status} ${response.statusText}`.trim(),
        )
      }

      let raw: string
      try {
        raw = await response.text()
      } catch (error) {
        throw new Error(`browser-translate: remote response read failed: ${errorMessage(error)}`)
      }

      let data: unknown
      try {
        data = JSON.parse(raw) as unknown
      } catch {
        throw new Error('browser-translate: remote response is not valid JSON')
      }
      if (
        typeof data !== 'object' ||
        data === null ||
        !('translatedText' in data) ||
        typeof data.translatedText !== 'string' ||
        !data.translatedText
      ) {
        throw new Error('browser-translate: remote response missing translatedText')
      }
      return data.translatedText
    },
  }
}

export { normalizeRemoteTranslateUrl }
