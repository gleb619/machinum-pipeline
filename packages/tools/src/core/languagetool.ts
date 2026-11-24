import type { ToolContext } from '@mt/core'
import {
  DEFAULT_LT_CHUNK_OVERLAP,
  DEFAULT_LT_CONCURRENCY,
  DEFAULT_LT_IMAGE,
  DEFAULT_LT_LANGUAGE,
  DEFAULT_LT_LEVEL,
  DEFAULT_LT_MAX_CHARS,
  DEFAULT_LT_TIMEOUT_MS,
  DEFAULT_LT_URL,
} from '../constants.js'
import { resolveTunedNum } from '../resolve-constants.js'
import type { ConstantsEnv } from '../resolve-constants.js'
import { errorMessage } from './values.js'

/**
 * LanguageTool client — self-hosted grammar/style checker over HTTP.
 *
 * The server is expected on loopback (`MT_LT_URL`, default `http://127.0.0.1:8010`);
 * no auth and no public API. Readiness is `GET /v2/languages`, a check is
 * `POST /v2/check` with a form-urlencoded body (the API does not accept JSON).
 */

/** LanguageTool checking strictness. */
export type LanguageToolLevel = 'default' | 'picky'

export interface LanguageToolReplacement {
  value: string
}

export interface LanguageToolContext {
  text: string
  offset: number
  length: number
}

export interface LanguageToolRuleCategory {
  id?: string
  name?: string
}

export interface LanguageToolRule {
  id?: string
  description?: string
  issueType?: string
  category?: LanguageToolRuleCategory
}

export interface LanguageToolMatch {
  message: string
  shortMessage?: string
  offset: number
  length: number
  replacements?: LanguageToolReplacement[]
  context?: LanguageToolContext
  sentence?: string
  rule?: LanguageToolRule
}

export interface LanguageToolSoftware {
  name?: string
  version?: string
  buildDate?: string
  apiVersion?: number
  premium?: boolean
  premiumStatus?: string
}

export interface LanguageToolCheckResponse {
  software?: LanguageToolSoftware
  language?: {
    name?: string
    code?: string
    detectedLanguage?: { name?: string; code?: string; confidence?: number }
  }
  matches: LanguageToolMatch[]
}

export interface CheckOptions {
  language?: string
  level?: LanguageToolLevel
  disabledRules?: string[]
  disabledCategories?: string[]
  enabledOnly?: boolean
}

/** One grammar/style issue, with an offset into the document that was checked. */
export interface NormalizedIssue {
  ruleId: string
  category: string
  message: string
  shortMessage?: string
  /** Offset relative to the start of the checked document. */
  globalOffset: number
  length: number
  /** Matched text. */
  text: string
  sentence?: string
  /** Replacement values, best first. */
  replacements: string[]
  issueType?: string
  /** Index of the batch item the offset belongs to (batch envelopes only). */
  itemIndex?: number
}

/** Error raised by the client; `status`/`body` carry the server response on non-2xx. */
export class LanguageToolError extends Error {
  readonly status?: number
  readonly body?: string

  constructor(message: string, options: { status?: number; body?: string } = {}) {
    super(message)
    this.name = 'LanguageToolError'
    this.status = options.status
    this.body = options.body
  }
}

function apiRoot(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v2$/, '')
}

/** `GET /v2/languages` response entry (only the fields we read). */
interface LanguageEntry {
  name?: string
  code?: string
  longCode?: string
}

export class LanguageToolClient {
  private readonly root: string
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(
    baseUrl: string = DEFAULT_LT_URL,
    timeoutMs: number = DEFAULT_LT_TIMEOUT_MS,
    fetchImpl: typeof fetch = globalThis.fetch,
  ) {
    this.root = apiRoot(baseUrl)
    this.timeoutMs = timeoutMs
    this.fetchImpl = fetchImpl
  }

  /** Available language codes (`GET /v2/languages`). Throws when unreachable. */
  async languages(): Promise<string[]> {
    const url = `${this.root}/v2/languages`
    const res = await this.request(url, { signal: AbortSignal.timeout(this.timeoutMs) })
    const body = await res.text()
    if (!res.ok) throw this.httpError(res.status, body, url)
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      throw new LanguageToolError(`languagetool returned invalid JSON (${url})`)
    }
    if (!Array.isArray(parsed)) return []
    const codes: string[] = []
    for (const entry of parsed as LanguageEntry[]) {
      const code = entry?.longCode ?? entry?.code ?? entry?.name
      if (typeof code === 'string' && code !== '') codes.push(code)
    }
    return codes
  }

  /** Check one text chunk (`POST /v2/check`, form-urlencoded). Throws on non-2xx. */
  async checkText(text: string, options: CheckOptions = {}): Promise<LanguageToolCheckResponse> {
    const url = `${this.root}/v2/check`
    const params = new URLSearchParams()
    params.set('text', text)
    params.set('language', options.language ?? DEFAULT_LT_LANGUAGE)
    params.set('level', options.level ?? DEFAULT_LT_LEVEL)
    if (options.disabledRules && options.disabledRules.length > 0) {
      params.set('disabledRules', options.disabledRules.join(','))
    }
    if (options.disabledCategories && options.disabledCategories.length > 0) {
      params.set('disabledCategories', options.disabledCategories.join(','))
    }
    if (options.enabledOnly !== undefined) params.set('enabledOnly', String(options.enabledOnly))

    const res = await this.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    const body = await res.text()
    if (!res.ok) throw this.httpError(res.status, body, url)
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      throw new LanguageToolError(`languagetool returned invalid JSON (${url})`)
    }
    const response = (parsed ?? {}) as Partial<LanguageToolCheckResponse>
    return {
      ...(response.software ? { software: response.software } : {}),
      ...(response.language ? { language: response.language } : {}),
      matches: Array.isArray(response.matches) ? response.matches : [],
    }
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, init)
    } catch (err) {
      // Network failure / timeout: no HTTP status, therefore retryable by the caller.
      throw new LanguageToolError(`languagetool request failed: ${errorMessage(err)} (${url})`)
    }
  }

  private httpError(status: number, body: string, url: string): LanguageToolError {
    return new LanguageToolError(
      `languagetool request failed: ${status} (${url}): ${body.slice(0, 500)}`,
      { status, body },
    )
  }
}

export interface LanguageToolHealth {
  ok: boolean
  baseUrl: string
  languageCount?: number
  error?: string
}

export interface LanguageToolRequestOptions {
  fetch?: typeof fetch
  timeoutMs?: number
}

/** Readiness probe (`GET /v2/languages`); never throws (mirror of `ollamaHealth`). */
export async function languagetoolHealth(
  baseUrl: string = DEFAULT_LT_URL,
  options: LanguageToolRequestOptions = {},
): Promise<LanguageToolHealth> {
  const root = apiRoot(baseUrl)
  try {
    const client = new LanguageToolClient(
      root,
      options.timeoutMs ?? DEFAULT_LT_TIMEOUT_MS,
      options.fetch ?? globalThis.fetch,
    )
    const languages = await client.languages()
    return { ok: true, baseUrl: root, languageCount: languages.length }
  } catch (err) {
    return { ok: false, baseUrl: root, error: errorMessage(err) }
  }
}

/** Fully resolved settings of both LanguageTool tools. */
export interface LanguageToolConfig {
  baseUrl: string
  language: string
  level: LanguageToolLevel
  maxChars: number
  chunkOverlap: number
  timeoutMs: number
  concurrency: number
  image: string
  disabledRules: string[]
  disabledCategories: string[]
}

function envNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

function envList(value: string | undefined): string[] {
  if (value === undefined) return []
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

function envLevel(value: string | undefined): LanguageToolLevel | undefined {
  if (value === 'default' || value === 'picky') return value
  return undefined
}

/**
 * Resolve `MT_LT_*` env values over the tunable-constant fallbacks
 * (`MT_CONST_<NAME>` → mt.json `settings.constants.<NAME>` → constant default).
 */
export function resolveLanguageToolConfig(
  env: Record<string, string | undefined>,
  ex?: ConstantsEnv,
  ctx?: ToolContext,
): LanguageToolConfig {
  const tunedNum = (name: string, fallback: number, envValue: string | undefined): number =>
    envNumber(envValue) ?? resolveTunedNum(name, fallback, ex, ctx)

  return {
    baseUrl: env.MT_LT_URL?.trim() || DEFAULT_LT_URL,
    language: env.MT_LT_LANGUAGE?.trim() || DEFAULT_LT_LANGUAGE,
    level: envLevel(env.MT_LT_LEVEL) ?? DEFAULT_LT_LEVEL,
    maxChars: Math.floor(
      tunedNum('DEFAULT_LT_MAX_CHARS', DEFAULT_LT_MAX_CHARS, env.MT_LT_MAX_CHARS),
    ),
    chunkOverlap: Math.floor(
      tunedNum('DEFAULT_LT_CHUNK_OVERLAP', DEFAULT_LT_CHUNK_OVERLAP, env.MT_LT_CHUNK_OVERLAP),
    ),
    timeoutMs: Math.floor(
      tunedNum('DEFAULT_LT_TIMEOUT_MS', DEFAULT_LT_TIMEOUT_MS, env.MT_LT_TIMEOUT_MS),
    ),
    concurrency: Math.max(
      1,
      Math.floor(tunedNum('DEFAULT_LT_CONCURRENCY', DEFAULT_LT_CONCURRENCY, env.MT_LT_CONCURRENCY)),
    ),
    image: env.MT_LT_IMAGE?.trim() || DEFAULT_LT_IMAGE,
    disabledRules: envList(env.MT_LT_DISABLED_RULES),
    disabledCategories: envList(env.MT_LT_DISABLED_CATEGORIES),
  }
}
