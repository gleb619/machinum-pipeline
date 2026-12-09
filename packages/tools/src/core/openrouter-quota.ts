import { LlmError, LlmNetworkError, LlmQuotaError } from './llm-errors.js'

/** Env var that disables the pre-flight quota guard (`0` / `false` / `no` / `off`). */
export const QUOTA_GUARD_ENV = 'MT_QUOTA_GUARD'
/** Env var carrying the expected request count of the run (e.g. chapters x requests per chapter). */
export const QUOTA_EXPECTED_ENV = 'MT_QUOTA_EXPECTED_REQUESTS'
/** Smallest meaningful pre-flight: refuse a key with no free-model requests left. */
export const DEFAULT_EXPECTED_REQUESTS = 1
export const DEFAULT_OPENROUTER_API_URL = 'https://openrouter.ai/api/v1'
export const QUOTA_PROBE_TIMEOUT_MS = 10_000

/** One key's free-model request budget, parsed from `GET /api/v1/key`. */
export interface KeyQuota {
  label?: string
  isFreeTier?: boolean
  usedRequests?: number
  limitRequests?: number
  /** Requests left in the current UTC day; undefined when the endpoint reports no cap. */
  remainingRequests?: number
  /** Set when this key's quota could not be read; the key then counts as zero remaining. */
  error?: string
}

export type QuotaVerdict = 'ok' | 'shard' | 'refuse'

/** How the expected request count compares to the pool's remaining request budget. */
export interface QuotaPlan {
  verdict: QuotaVerdict
  expectedRequests: number
  /** Sum across keys; `Infinity` when any key reports no cap. */
  remainingRequests: number
  shortfall: number
  keys: readonly KeyQuota[]
}

export interface QuotaProbeOptions {
  apiUrl?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined
}

/** A reported over-limit value (negative) means zero requests are left, not "unknown". */
function remainingCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : undefined
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Parse the `/api/v1/key` payload (`{ data: { free_model_daily_requests: { used, limit, remaining } } }`).
 * OpenRouter reports credits in dollars, but free models are limited by requests per UTC day, so
 * only that block feeds the decision. A missing block means "no request cap reported" (unknown).
 */
export function parseKeyQuota(payload: unknown): KeyQuota {
  const body = record(payload)
  const data = record(body?.data) ?? body
  if (!data) throw new LlmError('OpenRouter quota check failed: /key response is not an object')
  const daily = record(data.free_model_daily_requests)
  const used = count(daily?.used)
  const limit = count(daily?.limit)
  const reported = remainingCount(daily?.remaining)
  const remaining = reported ?? (limit !== undefined ? Math.max(0, limit - (used ?? 0)) : undefined)
  return {
    ...(typeof data.label === 'string' ? { label: data.label } : {}),
    ...(typeof data.is_free_tier === 'boolean' ? { isFreeTier: data.is_free_tier } : {}),
    ...(used !== undefined ? { usedRequests: used } : {}),
    ...(limit !== undefined ? { limitRequests: limit } : {}),
    ...(remaining !== undefined ? { remainingRequests: remaining } : {}),
  }
}

/**
 * Decide whether the pool covers `expectedRequests`: one key enough = `ok`, the sum enough =
 * `shard` (the existing OpenRouterPool round-robins requests), otherwise `refuse`. An unknown cap
 * or an empty pool is `ok`: the guard never invents a shortfall it cannot measure.
 */
export function planQuota(keys: readonly KeyQuota[], expectedRequests: number): QuotaPlan {
  const expected = Math.max(0, Math.floor(expectedRequests))
  let total = 0
  let best = 0
  let unlimited = false
  for (const key of keys) {
    const remaining = key.remainingRequests
    if (remaining === undefined) {
      unlimited = true
      continue
    }
    total += remaining
    best = Math.max(best, remaining)
  }
  let verdict: QuotaVerdict = 'ok'
  if (expected > 0 && keys.length > 0 && !unlimited) {
    if (best >= expected) verdict = 'ok'
    else if (total >= expected) verdict = 'shard'
    else verdict = 'refuse'
  }
  return {
    verdict,
    expectedRequests: expected,
    remainingRequests: unlimited ? Number.POSITIVE_INFINITY : total,
    shortfall: verdict === 'refuse' ? expected - total : 0,
    keys,
  }
}

/** Read one key's quota; never logs or embeds the key in an error message. */
export async function fetchKeyQuota(
  apiKey: string,
  options: QuotaProbeOptions = {},
): Promise<KeyQuota> {
  const apiUrl = (options.apiUrl ?? DEFAULT_OPENROUTER_API_URL).replace(/\/+$/, '')
  const request = options.fetchImpl ?? fetch
  let response: Response
  try {
    response = await request(`${apiUrl}/key`, {
      method: 'GET',
      headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
      signal: AbortSignal.timeout(options.timeoutMs ?? QUOTA_PROBE_TIMEOUT_MS),
    })
  } catch (err) {
    throw new LlmNetworkError(`OpenRouter quota check failed: ${messageOf(err)}`)
  }
  if (!response.ok) {
    throw new LlmError(`OpenRouter quota check failed: GET /key returned ${response.status}`, {
      status: response.status,
      retryable: response.status >= 500,
    })
  }
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new LlmError('OpenRouter quota check failed: /key returned invalid JSON')
  }
  return parseKeyQuota(payload)
}

/**
 * Read every key. An unreadable key counts as zero remaining so one revoked or rate-limited key
 * cannot abort a pool the other keys still cover; only an all-failed pool fails loudly.
 */
export async function fetchKeyQuotas(
  apiKeys: readonly string[],
  options: QuotaProbeOptions = {},
): Promise<KeyQuota[]> {
  const results = await Promise.allSettled(apiKeys.map((apiKey) => fetchKeyQuota(apiKey, options)))
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (apiKeys.length > 0 && failed.length === apiKeys.length) {
    throw failed[0]?.reason ?? new LlmError('OpenRouter quota check failed')
  }
  return results.map((result) =>
    result.status === 'fulfilled'
      ? result.value
      : { remainingRequests: 0, error: messageOf(result.reason) },
  )
}

/** Query every key of the pool and compare the totals with the expected request count. */
export async function checkOpenrouterQuota(
  apiKeys: readonly string[],
  expectedRequests: number,
  options: QuotaProbeOptions = {},
): Promise<QuotaPlan> {
  if (apiKeys.length === 0) return planQuota([], expectedRequests)
  return planQuota(await fetchKeyQuotas(apiKeys, options), expectedRequests)
}

/** Raised before the first request when the pool cannot cover the run. */
export class LlmQuotaShortfallError extends LlmQuotaError {
  readonly plan: QuotaPlan
  constructor(plan: QuotaPlan) {
    super(
      `OpenRouter free-tier quota short: need ${plan.expectedRequests} request(s), ` +
        `${plan.remainingRequests} remaining across ${plan.keys.length} key(s); short by ` +
        `${plan.shortfall}. Add keys to OPENROUTER_API_KEYS, wait for the UTC daily reset, or ` +
        `set ${QUOTA_GUARD_ENV}=0 to skip the pre-flight check.`,
    )
    this.plan = plan
  }
}

export function assertQuota(plan: QuotaPlan): void {
  if (plan.verdict === 'refuse') throw new LlmQuotaShortfallError(plan)
}

/** Opt-out flag; the guard is on unless `MT_QUOTA_GUARD` is a false-like value. */
export function quotaGuardEnabled(env: Record<string, string | undefined>): boolean {
  const value = env[QUOTA_GUARD_ENV]?.trim()
  return value === undefined || !/^(0|false|no|off)$/i.test(value)
}

/**
 * Expected request count from `MT_QUOTA_EXPECTED_REQUESTS`; unset or invalid means the smallest
 * pre-flight, an explicit `0` disables the guard.
 */
export function expectedRequestsFromEnv(env: Record<string, string | undefined>): number {
  const raw = env[QUOTA_EXPECTED_ENV]?.trim()
  if (raw === undefined || raw === '') return DEFAULT_EXPECTED_REQUESTS
  const value = Number.parseInt(raw, 10)
  return value >= 0 ? value : DEFAULT_EXPECTED_REQUESTS
}
