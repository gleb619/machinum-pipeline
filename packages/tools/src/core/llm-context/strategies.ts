import type { LlmMessage } from '../llm-client.js'
import { MARKER, cutText } from './helpers.js'
import type {
  DropMiddleOptions,
  DropOldestOptions,
  ShrinkStrategy,
  SlidingWindowOptions,
  StrategySpec,
  SummarizeOptions,
  TruncateOptions,
} from './types.js'

function truncateStrategy(
  name: string,
  mode: 'tail' | 'head' | 'lines' | 'headtail',
  opts: TruncateOptions = {},
): ShrinkStrategy {
  const minChars = opts.minChars ?? 200
  return {
    name,
    apply(messages, budget, h) {
      let cur = messages
      for (let iter = 0; iter < 100; iter++) {
        const total = h.count(cur)
        if (total <= budget.limit) break
        const over = total - budget.limit
        const cands = cur
          .map((m, i) => ({ m, i, t: h.countText(m.content) }))
          .filter(
            ({ m, i }) => !h.isProtected(m, i, cur) && m.content.length > minChars + MARKER.length,
          )
          .sort((a, b) => b.t - a.t)
        const top = cands[0]
        if (!top) break
        const keepTokens = Math.max(1, top.t - over)
        let keepChars = Math.floor((top.m.content.length * keepTokens) / Math.max(1, top.t))
        // leave room for the marker line so every pass makes progress
        keepChars = Math.max(minChars, keepChars - MARKER.length - 1)
        const next = cutText(top.m.content, keepChars, mode)
        if (next.length >= top.m.content.length) break
        cur = cur.map((m, i) => (i === top.i ? { ...m, content: next } : m))
      }
      return cur
    },
  }
}

export const truncateTail = (o?: TruncateOptions): ShrinkStrategy =>
  truncateStrategy('truncateTail', 'tail', o)
export const truncateHead = (o?: TruncateOptions): ShrinkStrategy =>
  truncateStrategy('truncateHead', 'head', o)
/** Drops whole lines from the middle of the largest messages, keeping head and tail lines. */
export const truncateLines = (o?: TruncateOptions): ShrinkStrategy =>
  truncateStrategy('truncateLines', 'lines', o)

/** Drop the oldest unprotected messages until it fits. */
export function dropOldest(opts: DropOldestOptions = {}): ShrinkStrategy {
  const keepLast = opts.keepLast ?? 0
  return {
    name: 'dropOldest',
    apply(messages, budget, h) {
      let cur = messages
      while (h.count(cur) > budget.limit) {
        const idx = cur.findIndex((m, i) => i < cur.length - keepLast && !h.isProtected(m, i, cur))
        if (idx < 0) break
        cur = cur.filter((_, i) => i !== idx)
      }
      return cur
    },
  }
}

/** Drop messages from the middle of the conversation outward; keep opening and recent turns. */
export function dropMiddle(opts: DropMiddleOptions = {}): ShrinkStrategy {
  const keepHead = opts.keepHead ?? 1
  const keepTail = opts.keepTail ?? 2
  return {
    name: 'dropMiddle',
    apply(messages, budget, h) {
      let cur = messages
      while (h.count(cur) > budget.limit) {
        const un = cur.map((_, i) => i).filter((i) => !h.isProtected(cur[i] as LlmMessage, i, cur))
        const removable = un.slice(keepHead, Math.max(keepHead, un.length - keepTail))
        if (removable.length === 0) break
        const victim = removable[Math.floor(removable.length / 2)] as number
        cur = cur.filter((_, i) => i !== victim)
      }
      return cur
    },
  }
}

/** Keep protected messages + the last `size` others; shrink the window until it fits. */
export function slidingWindow(opts: SlidingWindowOptions = {}): ShrinkStrategy {
  const size = opts.size ?? 10
  return {
    name: 'slidingWindow',
    apply(messages, budget, h) {
      const un = messages
        .map((_, i) => i)
        .filter((i) => !h.isProtected(messages[i] as LlmMessage, i, messages))
      let result = messages
      for (let s = Math.min(size, un.length); s >= 0; s--) {
        const keep = new Set(un.slice(un.length - s))
        result = messages.filter((m, i) => keep.has(i) || h.isProtected(m, i, messages))
        if (h.count(result) <= budget.limit) return result
      }
      return result
    },
  }
}

/**
 * Summarize the oldest unprotected messages into ONE message via the LlmClient.
 * Falls back to `dropOldest` when there is no client or the call fails.
 */
export function summarize(opts: SummarizeOptions = {}): ShrinkStrategy {
  const keepLast = opts.keepLast ?? 4
  const maxWords = opts.maxWords ?? 200
  const promptName = opts.promptName ?? 'context.summarize'
  return {
    name: 'summarize',
    async apply(messages, budget, h) {
      const un = messages
        .map((_, i) => i)
        .filter((i) => !h.isProtected(messages[i] as LlmMessage, i, messages))
      const older = un.slice(0, Math.max(0, un.length - keepLast))
      if (older.length === 0) return messages
      const fallback = () => dropOldest({ keepLast }).apply(messages, budget, h)
      if (!h.llm || !h.model) {
        h.report('fallback:no-llm')
        return fallback()
      }
      try {
        let transcript = older
          .map((i) => `${(messages[i] as LlmMessage).role}: ${(messages[i] as LlmMessage).content}`)
          .join('\n')
        const maxTranscript = Math.max(200, budget.limit - 500)
        const t = h.countText(transcript)
        if (t > maxTranscript) {
          transcript = cutText(
            transcript,
            Math.floor((transcript.length * maxTranscript) / t),
            'tail',
          )
        }
        const res = await h.llm.chatCompletion({
          model: h.model,
          temperature: 0,
          messages: [{ role: 'user', content: h.prompt(promptName, { transcript, maxWords }) }],
          signal: h.signal,
        })
        const summary = res.content.trim()
        if (!summary) throw new Error('empty summary')
        const first = older[0] as number
        const drop = new Set(older)
        const out: LlmMessage[] = []
        messages.forEach((m, i) => {
          if (i === first) {
            out.push({ role: 'user', content: `[Summary of earlier conversation]\n${summary}` })
          }
          if (!drop.has(i)) out.push(m)
        })
        return out
      } catch (err) {
        h.report(`fallback:${err instanceof Error ? err.message : 'error'}`)
        return fallback()
      }
    },
  }
}

export type StrategyFactory = (options?: Record<string, unknown>) => ShrinkStrategy

/** Name -> factory. Extend with `registerShrinkStrategy` to use custom names in config/env. */
export const shrinkStrategies = new Map<string, StrategyFactory>([
  ['truncateLines', (o) => truncateLines(o)],
  ['truncateTail', (o) => truncateTail(o)],
  ['truncateHead', (o) => truncateHead(o)],
  ['dropOldest', (o) => dropOldest(o)],
  ['dropMiddle', (o) => dropMiddle(o)],
  ['slidingWindow', (o) => slidingWindow(o)],
  ['summarize', (o) => summarize(o)],
])

export function registerShrinkStrategy(name: string, factory: StrategyFactory): void {
  shrinkStrategies.set(name, factory)
}

export function resolveStrategy(spec: StrategySpec): ShrinkStrategy {
  if (typeof spec === 'object' && !Array.isArray(spec)) return spec
  const [name, options] = Array.isArray(spec) ? spec : [spec, undefined]
  const factory = shrinkStrategies.get(name)
  if (!factory) {
    throw new Error(
      `Unknown context strategy '${name}'. Known: ${[...shrinkStrategies.keys()].join(', ')}`,
    )
  }
  return factory(options)
}

export const DEFAULT_STRATEGIES: StrategySpec[] = ['dropOldest', 'truncateLines']
