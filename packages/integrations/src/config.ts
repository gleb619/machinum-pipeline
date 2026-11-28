import { createHash } from 'node:crypto'
import type { MetricsSinkConfig } from '@mt/core'

/** Read one env value; empty strings count as unset. */
export function envValue(
  config: Pick<MetricsSinkConfig, 'env' | 'options'>,
  key: string,
): string | undefined {
  const option = optionMap(config.options)[key]
  const value = option ?? config.env[key]
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** `name:key=value|key=value` sink options, last one wins. */
export function optionMap(options: readonly string[]): Record<string, string> {
  const map: Record<string, string> = {}
  for (const option of options) {
    const separator = option.indexOf('=')
    if (separator <= 0) continue
    map[option.slice(0, separator).trim()] = option.slice(separator + 1).trim()
  }
  return map
}

/** Positive integer from config, else the fallback. */
export function numberValue(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

/** `k=v,k2=v2` header list. */
export function parseHeaders(value: string | undefined): Record<string, string> {
  if (value === undefined) return {}
  const headers: Record<string, string> = {}
  for (const entry of value.split(',')) {
    const separator = entry.indexOf('=')
    if (separator <= 0) continue
    const key = entry.slice(0, separator).trim()
    const headerValue = entry.slice(separator + 1).trim()
    if (key !== '' && headerValue !== '') headers[key] = headerValue
  }
  return headers
}

/** Stable hex id (trace/span/event ids) from an arbitrary string. */
export function hashId(value: string, length: number): string {
  return createHash('sha256').update(value).digest('hex').slice(0, length)
}

/** ISO timestamp → nanoseconds since epoch as a decimal string (OTLP JSON). */
export function unixNanos(iso: string): string {
  return (BigInt(Date.parse(iso)) * 1_000_000n).toString()
}

/** Add milliseconds to an ISO timestamp and return nanoseconds. */
export function unixNanosAfter(iso: string, durationMs: number): string {
  return (BigInt(Date.parse(iso) + Math.round(durationMs)) * 1_000_000n).toString()
}
