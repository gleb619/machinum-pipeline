import { countTextTokens } from '../../normalization/token-counter.js'
import type { ShrinkHelpers } from './types.js'

export const MESSAGE_OVERHEAD = 4

export const defaultCountTokens = (text: string): number => countTextTokens(text)

export const MARKER = '[...truncated...]'

export type CutMode = 'tail' | 'head' | 'lines' | 'headtail'

export function makeHelpers(
  countTokens: (text: string) => number,
  base: Pick<ShrinkHelpers, 'llm' | 'model' | 'prompt' | 'report' | 'signal'>,
  preserveSystem: boolean,
  preserveLastUser: boolean,
): ShrinkHelpers {
  return {
    ...base,
    countText: countTokens,
    count: (msgs) => msgs.reduce((n, m) => n + countTokens(m.content) + MESSAGE_OVERHEAD, 0),
    isProtected: (m, i, all) => {
      if (preserveSystem && m.role === 'system') return true
      if (preserveLastUser && m.role === 'user') {
        for (let j = all.length - 1; j >= 0; j--) {
          if (all[j]?.role === 'user') return j === i
        }
      }
      return false
    },
  }
}

export function unmark(text: string): string {
  return text.includes(MARKER)
    ? text
        .split('\n')
        .filter((l) => l !== MARKER)
        .join('\n')
    : text
}

export function cutText(raw: string, keep: number, mode: CutMode): string {
  const text = unmark(raw)
  if (text.length <= keep) return raw
  if (mode === 'tail') return `${text.slice(0, keep)}\n${MARKER}`
  if (mode === 'head') return `${MARKER}\n${text.slice(text.length - keep)}`
  if (mode === 'headtail') {
    const half = Math.max(1, Math.floor(keep / 2))
    return `${text.slice(0, half)}\n${MARKER}\n${text.slice(text.length - half)}`
  }
  const lines = text.split('\n')
  if (lines.length <= 2) return cutText(text, keep, 'tail')
  const half = Math.max(1, Math.floor(keep / 2))
  const head: string[] = []
  const tail: string[] = []
  let used = 0
  for (const l of lines) {
    if (used + l.length > half && head.length > 0) break
    head.push(l)
    used += l.length + 1
  }
  used = 0
  for (let i = lines.length - 1; i >= head.length; i--) {
    const l = lines[i] as string
    if (used + l.length > half && tail.length > 0) break
    tail.unshift(l)
    used += l.length + 1
  }
  if (head.length + tail.length >= lines.length) return cutText(text, keep, 'tail')
  return [...head, MARKER, ...tail].join('\n')
}

/** Shrink one message to roughly `budget` tokens, keeping head and tail with a marker. */
export function truncateLastMessage(
  text: string,
  budgetTokens: number,
  countText: (text: string) => number,
): string {
  const total = countText(text)
  if (total <= budgetTokens) return text
  let cur = text
  for (let iter = 0; iter < 100; iter++) {
    const t = countText(cur)
    if (t <= budgetTokens) break
    // head+marker+tail: budget split across both halves, minus marker overhead
    const keepChars = Math.max(
      8,
      Math.floor((cur.length * budgetTokens) / (2 * Math.max(1, t))) - MARKER.length - 2,
    )
    const next = cutText(cur, keepChars, 'headtail')
    if (next.length >= cur.length) break
    cur = next
  }
  return cur
}
