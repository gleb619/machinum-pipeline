import type { LlmClient, LlmMessage } from '../llm-client.js'
import type { LlmConfigLayer } from '../llm-config.js'

export interface ShrinkBudget {
  /** Max tokens allowed for the input messages. */
  limit: number
}

export interface ShrinkHelpers {
  countText(text: string): number
  /** Tokens for a whole message list (content + small per-message overhead). */
  count(messages: LlmMessage[]): number
  /** True for messages strategies must not remove/alter (system, last user by default). */
  isProtected(message: LlmMessage, index: number, all: LlmMessage[]): boolean
  /** Client for LLM-backed strategies (lazy; may be absent). */
  llm?: LlmClient
  model?: string
  /** Render a named prompt through the prompt override chain. */
  prompt(name: string, vars: Record<string, unknown>): string
  /** Record a note (e.g. fallback) in `contextWindow.applied`. */
  report(note: string): void
  signal?: AbortSignal
}

export interface ShrinkStrategy {
  name: string
  apply(
    messages: LlmMessage[],
    budget: ShrinkBudget,
    helpers: ShrinkHelpers,
  ): LlmMessage[] | Promise<LlmMessage[]>
}

export type StrategySpec = string | ShrinkStrategy | [string, Record<string, unknown>]

export interface ContextWindowRecord {
  before: number
  after: number
  budget: number | null
  fits: boolean
  applied: Array<{ name: string; before: number; after: number; note?: string }>
}

export interface TruncateOptions {
  /** Never cut a message below this many characters. Default 200. */
  minChars?: number
}

export interface DropOldestOptions {
  /** Keep at least this many most-recent messages (besides protected ones). Default 0. */
  keepLast?: number
}

export interface DropMiddleOptions {
  /** Unprotected messages kept at the start. Default 1. */
  keepHead?: number
  /** Unprotected messages kept at the end. Default 2. */
  keepTail?: number
}

export interface SlidingWindowOptions {
  /** Max unprotected messages kept (shrinks further if still too big). Default 10. */
  size?: number
}

export interface SummarizeOptions {
  /** Most recent unprotected messages kept verbatim. Default 4. */
  keepLast?: number
  /** Target summary length passed to the prompt. Default 200. */
  maxWords?: number
  /** Prompt name (override via the prompt chain). Default `context.summarize`. */
  promptName?: string
}

/** What to do when the last user message alone exceeds the remaining budget. */
export type LastMessageStrategy = 'off' | 'truncate' | 'summarize' | 'error'

export interface FitOptions {
  /** Token budget for input messages; undefined/null = no-op. */
  limit?: number | null
  strategies?: StrategySpec[]
  countTokens?: (text: string) => number
  preserveSystem?: boolean
  preserveLastUser?: boolean
  llm?: LlmClient
  model?: string
  prompt?: (name: string, vars: Record<string, unknown>) => string
  signal?: AbortSignal
  /** Oversize last user message handling. Default 'off' (report fits=false). */
  lastMessage?: LastMessageStrategy
  /** Words budget passed to the summarize prompt. Default 200. */
  lastMessageMaxWords?: number
}

export interface ContextConfigLayer {
  maxTokens?: number
  contextLimit?: number
  reserve?: number
  strategies?: StrategySpec[]
  /** Oversize last user message handling (see `LastMessageStrategy`). */
  lastMessage?: LastMessageStrategy
  /** Use the model's known context window when no explicit limit is set. Default true. */
  autoLimit?: boolean
}

export interface ResolvedContextConfig {
  /** Effective input budget, or null when nothing is configured. */
  limit: number | null
  maxTokens?: number
  contextLimit?: number
  reserve: number
  strategies: StrategySpec[]
  lastMessage: LastMessageStrategy
  autoLimit: boolean
  sources: Record<string, string>
}

export interface ResolveContextConfigArgs {
  /** Per-item overrides (highest). */
  input?: ContextConfigLayer
  /** Tool factory options. */
  options?: ContextConfigLayer
  /** Envelope meta; reads `meta.context`. */
  meta?: Record<string, unknown>
  /** mt.json settings: `context.maxTokens`, `context.contextLimit`, `context.reserve`, `context.strategies`, `context.lastMessage`, `context.autoLimit`, `context.limits`. */
  settings?: Record<string, unknown>
  /** `MT_CONTEXT_MAX_TOKENS`, `MT_CONTEXT_LIMIT`, `MT_CONTEXT_RESERVE`, `MT_CONTEXT_STRATEGIES`, `MT_CONTEXT_LAST_MESSAGE`, `MT_CONTEXT_AUTO_LIMIT`, `MT_CONTEXT_LIMITS`. */
  env?: Record<string, string | undefined>
  /** Model's known context limit (used only when nothing else sets contextLimit). */
  modelLimit?: number
  /** Fallback reserve (e.g. request.maxTokens) when no layer sets one. */
  outputReserve?: number
}

export interface ModelContextLimitEntry {
  /** Glob-ish pattern: `*` matches anything; matched against the full id and the id without provider prefix (`openai/gpt-4o` -> also `gpt-4o`). */
  pattern: string
  limit: number
}

export interface ContextWindowOptions extends ContextConfigLayer {
  countTokens?: (text: string) => number
  preserveSystem?: boolean
  preserveLastUser?: boolean
  /**
   * Look up the model's known context window when no explicit limit is configured.
   * Default true: a known model id implies a budget. Disable with `autoLimit: false`
   * / `MT_CONTEXT_AUTO_LIMIT=0` / settings `context.autoLimit: false`.
   */
  autoLimit?: boolean
  /** Words budget for `lastMessage: 'summarize'`. Default 200. */
  lastMessageMaxWords?: number
  /** `'throw'` raises LlmContextLengthError when the result still does not fit. Default `'pass'`. */
  onOverflow?: 'pass' | 'throw'
  /** Client for `summarize` (instance or factory). Default: created from LLM config (ctx/meta/env). */
  llm?:
    | LlmClient
    | ((
        ctx: import('@mt/core').ToolContext | undefined,
        meta: Record<string, unknown>,
      ) => LlmClient)
  /** LLM config layer used when creating the summarize client. */
  llmConfig?: LlmConfigLayer
  /** Prompt overrides (e.g. `{ 'context.summarize': '@prompts/sum.md' }`). */
  prompts?: Record<string, string>
  /** Model used for the summarize call. Default: request model / resolved LLM config model. */
  model?: string
}

export interface FitArgs {
  messages: LlmMessage[]
  ctx?: import('@mt/core').ToolContext
  meta?: Record<string, unknown>
  /** Per-item config overrides. */
  input?: ContextConfigLayer
  model?: string
  outputReserve?: number
  /** Force a smaller limit (used by shrink-and-retry). */
  limitOverride?: number
  /** Override `preserveLastUser` for this call (plain-text items are not protected). */
  preserveLastUser?: boolean
  signal?: AbortSignal
  /** Override the resolved `lastMessage` strategy for this call. */
  lastMessage?: LastMessageStrategy
}

export type Fitter = (
  args: FitArgs,
) => Promise<{ messages: LlmMessage[]; record: ContextWindowRecord }>

export interface ContextWindowItemObject {
  messages: LlmMessage[]
  /** Per-item overrides of maxTokens / contextLimit / reserve / strategies. */
  context?: ContextConfigLayer
  model?: string
  /** Output token cap; used as the default reserve. */
  maxTokens?: number
  [k: string]: unknown
}

/** Accepted item shapes; output keeps the input shape. */
export type ContextWindowItem = string | LlmMessage[] | ContextWindowItemObject
