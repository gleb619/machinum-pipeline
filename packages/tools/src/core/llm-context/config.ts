import { parseCount as numOf } from '../values.js'
import { DEFAULT_STRATEGIES } from './strategies.js'
import type {
  ContextConfigLayer,
  LastMessageStrategy,
  ResolveContextConfigArgs,
  ResolvedContextConfig,
  StrategySpec,
} from './types.js'

function stratList(v: unknown): StrategySpec[] | undefined {
  if (Array.isArray(v) && v.length > 0) return v as StrategySpec[]
  if (typeof v === 'string' && v.trim()) {
    return v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return undefined
}

// constants-allow: typed with a module-local type
const LAST_MESSAGE_VALUES: readonly LastMessageStrategy[] = [
  'off',
  'truncate',
  'summarize',
  'error',
]

function lastMessageOf(v: unknown): LastMessageStrategy | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined
  const s = v.trim().toLowerCase()
  return (LAST_MESSAGE_VALUES as readonly string[]).includes(s)
    ? (s as LastMessageStrategy)
    : undefined
}

function boolOf(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') {
    if (/^(1|true|yes|on)$/i.test(v)) return true
    if (/^(0|false|no|off)$/i.test(v)) return false
  }
  return undefined
}

function ctxLayer(raw: Record<string, unknown> | undefined): ContextConfigLayer {
  return {
    maxTokens: numOf(raw?.maxTokens),
    contextLimit: numOf(raw?.contextLimit),
    reserve: numOf(raw?.reserve),
    strategies: stratList(raw?.strategies),
    lastMessage: lastMessageOf(raw?.lastMessage),
    autoLimit: boolOf(raw?.autoLimit),
  }
}

/**
 * Pure. Precedence per field: input > options > meta.context > settings (`context.*`) > env > default.
 * `limit = min(maxTokens, contextLimit - reserve)` over whichever are set; null when neither is.
 */
export function resolveContextConfig(args: ResolveContextConfigArgs = {}): ResolvedContextConfig {
  const s = args.settings ?? {}
  const e = args.env ?? {}
  const layers: Array<[string, ContextConfigLayer]> = [
    ['input', ctxLayer(args.input as Record<string, unknown> | undefined)],
    ['options', ctxLayer(args.options as Record<string, unknown> | undefined)],
    ['meta', ctxLayer(args.meta?.context as Record<string, unknown> | undefined)],
    [
      'settings',
      ctxLayer({
        maxTokens: s['context.maxTokens'],
        contextLimit: s['context.contextLimit'],
        reserve: s['context.reserve'],
        strategies: s['context.strategies'],
        lastMessage: s['context.lastMessage'],
        autoLimit: s['context.autoLimit'],
      }),
    ],
    [
      'env',
      ctxLayer({
        maxTokens: e.MT_CONTEXT_MAX_TOKENS,
        contextLimit: e.MT_CONTEXT_LIMIT,
        reserve: e.MT_CONTEXT_RESERVE,
        strategies: e.MT_CONTEXT_STRATEGIES,
        lastMessage: e.MT_CONTEXT_LAST_MESSAGE,
        autoLimit: e.MT_CONTEXT_AUTO_LIMIT,
      }),
    ],
  ]
  const sources: Record<string, string> = {}
  function pick<K extends keyof ContextConfigLayer>(k: K): ContextConfigLayer[K] | undefined {
    for (const [name, l] of layers) {
      if (l[k] !== undefined) {
        sources[k] = name
        return l[k]
      }
    }
    return undefined
  }
  const maxTokens = pick('maxTokens')
  const contextLimit = pick('contextLimit') ?? args.modelLimit
  const reserve = pick('reserve') ?? args.outputReserve ?? 0
  const picked = pick('strategies')
  if (!picked) sources.strategies = 'default'
  const strategies = picked ?? DEFAULT_STRATEGIES
  const lastMessage = pick('lastMessage') ?? 'off'
  const autoLimit = pick('autoLimit') ?? true
  const candidates: number[] = []
  if (maxTokens !== undefined) candidates.push(maxTokens)
  if (contextLimit !== undefined) candidates.push(Math.max(0, contextLimit - reserve))
  return {
    limit: candidates.length > 0 ? Math.min(...candidates) : null,
    maxTokens,
    contextLimit,
    reserve,
    strategies,
    lastMessage,
    autoLimit,
    sources,
  }
}
