/**
 * `.log()` rendering helpers — kept out of `builder.ts` so the builder stays within the
 * file-size gate.
 */

/** DSL level used by `.log()`; `'log'` maps to severity `info`. */
export type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug'

/** Max text length (chars) for `.log()` truncation: cut center, concat start + "..." + end, show length. */
export const LOG_TEXT_MAX_LENGTH = 200

/** Truncate text for logging: cut the center, concat start + "..." + end, and report the original length.
 * For text longer than `maxLength`, returns `<start>...<end> (length: N chars)`; otherwise returns the text unchanged. */
export function truncateText(text: string, maxLength: number = LOG_TEXT_MAX_LENGTH): string {
  if (text.length <= maxLength) return text
  const ellipsis = '...'
  const available = maxLength - ellipsis.length
  const half = Math.floor(available / 2)
  const start = text.slice(0, half)
  const end = text.slice(-Math.ceil(available / 2))
  return `${start}${ellipsis}${end} (length: ${text.length} chars)`
}

/**
 * Render an envelope item as a deterministic single-line string: strings pass
 * through (truncated if `truncate`), primitives via `String()`, objects via
 * compact `JSON.stringify` with a `String()` fallback. Newlines stay in the
 * value — `formatLogLine` escapes them.
 */
export function renderLogItem(item: unknown, truncate: boolean): string {
  if (typeof item === 'string') return truncate ? truncateText(item) : item
  if (item === null || item === undefined) return String(item)
  const type = typeof item
  if (type !== 'object' && type !== 'function') return String(item)
  try {
    const json = JSON.stringify(item)
    return json ?? String(item)
  } catch {
    return String(item)
  }
}
