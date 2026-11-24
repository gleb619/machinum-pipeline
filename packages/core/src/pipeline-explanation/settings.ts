import { DEFAULT_MT_CONFIG } from '../config.js'
import type { ErrorPolicy } from '../contexts.js'
import { resolveRetryPolicy } from '../engine/retry.js'
import type { PartialRetryPolicy } from '../engine/retry.js'
import type { MtConfig, RetryPolicy, Settings } from '../types.js'
import type { PipelineExplanation } from './types.js'

export interface EffectiveDefaults {
  retry: RetryPolicy
  onError: ErrorPolicy
  concurrency: number
}

export function settingsOf(config: Partial<MtConfig>): Settings {
  const settings: Settings = { ...(config.settings ?? {}) }
  if (config.uris) settings.uris = config.uris
  return settings
}

export function declaredLlm(settings: Settings): NonNullable<PipelineExplanation['llm']> {
  const tool = declaredSetting(settings['llm.tool'])
  const model = declaredSetting(settings['llm.model'])
  return {
    ...(tool !== undefined ? { tool } : {}),
    ...(model !== undefined ? { model } : {}),
    note: 'Declared mt.json values only. Env MT_LLM_TOOL / MT_LLM_MODEL override them at run time; an unset tool falls back to `mock`.',
  }
}

function declaredSetting(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

export function effectiveDefaults(config: Partial<MtConfig>): EffectiveDefaults {
  const base = DEFAULT_MT_CONFIG.defaults
  return {
    retry: resolveRetryPolicy(undefined, undefined, withDefaultRetry(config.defaults?.retry)),
    onError: config.defaults?.onError ?? base.onError,
    concurrency: resolveConcurrency(config.defaults?.concurrency),
  }
}

/**
 * Mirror `loadGlobalContext()` without loading `.env` or the vault: `resolveRetry`
 * fills every unset field from DEFAULT_MT_CONFIG before `resolveRetryPolicy` validates.
 */
function withDefaultRetry(retry: PartialRetryPolicy | undefined): PartialRetryPolicy {
  const base = DEFAULT_MT_CONFIG.defaults.retry
  return {
    max: retry?.max ?? base.max,
    backoffMs: retry?.backoffMs ?? base.backoffMs,
    strategy: retry?.strategy ?? base.strategy,
    ...(retry?.maxBackoffMs !== undefined ? { maxBackoffMs: retry.maxBackoffMs } : {}),
  }
}

/** Same validation `loadGlobalContext()` applies to `defaults.concurrency`. */
function resolveConcurrency(value: number | undefined): number {
  const base = DEFAULT_MT_CONFIG.defaults.concurrency
  if (value === undefined) return base
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(
      `Invalid mt.json: defaults.concurrency must be a positive integer, got ${JSON.stringify(value)}`,
    )
  }
  return value
}

const CREDENTIAL_PATTERN = /(?:key|token|secret|password|passwd|credential|auth)/i

/**
 * Copy env defaults with credential-looking values masked, in Markdown and JSON alike.
 * A key or value that looks like a credential keeps its name and loses its value.
 */
export function maskEnvDefaults(envDefaults: Record<string, string>): Record<string, string> {
  const masked: Record<string, string> = {}
  for (const [key, value] of Object.entries(envDefaults)) {
    masked[key] = CREDENTIAL_PATTERN.test(key) || CREDENTIAL_PATTERN.test(value) ? '***' : value
  }
  return masked
}
