import type { ModelContextLimitEntry } from './types.js'

/**
 * Maintained best-effort table of model context windows (major families).
 * First match wins; user entries (option/env/settings) take precedence over
 * the whole table. Extend or correct via `MT_CONTEXT_LIMITS` / mt.json
 * `context.limits` without waiting for a release.
 */
export const MODEL_CONTEXT_LIMITS: ModelContextLimitEntry[] = [
  { pattern: 'claude*', limit: 200_000 },
  { pattern: 'gpt-5*', limit: 400_000 },
  { pattern: 'gpt-4.1*', limit: 1_000_000 },
  { pattern: 'gpt-4o*', limit: 128_000 },
  { pattern: 'o1*', limit: 200_000 },
  { pattern: 'o3*', limit: 200_000 },
  { pattern: 'o4*', limit: 200_000 },
  { pattern: 'gpt-4-turbo*', limit: 128_000 },
  { pattern: 'gpt-4-32k*', limit: 32_768 },
  { pattern: 'gpt-4*', limit: 8_192 },
  { pattern: 'gpt-3.5*', limit: 16_385 },
  { pattern: 'gemini-2.5*', limit: 1_000_000 },
  { pattern: 'gemini-2.0*', limit: 1_000_000 },
  { pattern: 'gemini-1.5*', limit: 1_000_000 },
  { pattern: 'gemini*', limit: 32_768 },
  { pattern: 'llama-4*', limit: 1_000_000 },
  { pattern: 'llama-3.3*', limit: 128_000 },
  { pattern: 'llama-3.2*', limit: 128_000 },
  { pattern: 'llama-3.1*', limit: 128_000 },
  { pattern: 'llama-3*', limit: 8_192 },
  { pattern: 'llama-2*', limit: 4_096 },
  { pattern: 'mistral-large*', limit: 128_000 },
  { pattern: 'mistral-small*', limit: 128_000 },
  { pattern: 'mistral-nemo*', limit: 128_000 },
  { pattern: 'devstral*', limit: 128_000 },
  { pattern: 'mixtral*', limit: 32_768 },
  { pattern: 'codestral*', limit: 32_768 },
  { pattern: 'ministral*', limit: 32_768 },
  { pattern: 'mistral*', limit: 32_768 },
  { pattern: 'deepseek*', limit: 65_536 },
  { pattern: 'qwen-max*', limit: 32_768 },
  { pattern: 'qwen*', limit: 128_000 },
]

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`, 'i')
}

function matchOneLimit(model: string, pattern: string): boolean {
  const bare = model.includes('/') ? (model.split('/').pop() as string) : model
  const re = globToRegExp(pattern.trim())
  return re.test(model) || re.test(bare)
}

/** Parse a user limit table: JSON string or object `{ "pattern": number }`. */
export function parseContextLimits(v: unknown): Record<string, number> | undefined {
  let raw: unknown = v
  if (typeof v === 'string') {
    if (!v.trim()) return undefined
    try {
      raw = JSON.parse(v)
    } catch {
      return undefined
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, number> = {}
  for (const [k, n] of Object.entries(raw)) {
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[k] = n
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Best-effort known context window for a model id (undefined when unknown).
 * `limits` (and env `MT_CONTEXT_LIMITS` / settings `context.limits` when passed
 * via createFitter) override the built-in table; first match wins.
 */
export function modelContextLimit(
  model: string | undefined,
  limits?: Record<string, number>,
): number | undefined {
  if (!model) return undefined
  if (limits) {
    for (const [pattern, limit] of Object.entries(limits)) {
      if (matchOneLimit(model, pattern)) return limit
    }
  }
  for (const { pattern, limit } of MODEL_CONTEXT_LIMITS) {
    if (matchOneLimit(model, pattern)) return limit
  }
  return undefined
}
