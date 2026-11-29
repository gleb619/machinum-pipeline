import { itemOf, withItem } from '@mt/core'
import type { Exchange } from '@mt/core'
import type { LlmResponse } from '../llm-client.js'
import type { GateState } from './types.js'

export async function mapEnv<A, B>(
  env: Exchange<A>,
  fn: (a: A, index: number) => Promise<B>,
): Promise<Exchange<B>> {
  const inputs = env.items ?? [itemOf(env)]
  const out: B[] = []
  for (let i = 0; i < inputs.length; i++) out.push(await fn(inputs[i] as A, i))
  const next = withItem(env, out[0] as B)
  return env.items ? { ...next, items: out } : next
}

export const zeroUsage = (): GateState['usage'] => ({
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  calls: 0,
  cached: 0,
})

export function addUsage(u: GateState['usage'], r: LlmResponse): GateState['usage'] {
  const cost = (u.costUsd ?? 0) + (r.usage.costUsd ?? 0)
  return {
    promptTokens: u.promptTokens + r.usage.promptTokens,
    completionTokens: u.completionTokens + r.usage.completionTokens,
    totalTokens: u.totalTokens + r.usage.totalTokens,
    ...(r.usage.costUsd !== undefined || u.costUsd !== undefined ? { costUsd: cost } : {}),
    calls: u.calls + 1,
    cached: u.cached + (r.cached ? 1 : 0),
  }
}

/** Pull the first JSON value out of model text (handles ``` fences and surrounding prose). */
export function extractJson(content: string): unknown {
  const text = content.trim()
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidates = [text]
  if (fenced?.[1]) candidates.unshift(fenced[1].trim())
  for (const c of candidates) {
    try {
      return JSON.parse(c)
    } catch {
      // try next
    }
  }
  const start = text.search(/[[{]/)
  if (start >= 0) {
    const open = text[start] as string
    const close = open === '{' ? '}' : ']'
    const end = text.lastIndexOf(close)
    if (end > start) return JSON.parse(text.slice(start, end + 1))
  }
  throw new SyntaxError('no JSON value found in model output')
}

export function shrinkAttempts(v: boolean | number | undefined): number {
  if (v === true) return 2
  if (typeof v === 'number') return Math.max(0, Math.floor(v))
  return 0
}
