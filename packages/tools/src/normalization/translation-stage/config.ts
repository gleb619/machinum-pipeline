import { chapterSelection } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { estimateReasoningReserve } from '../../core/chunk-processor.js'
import { readCtx, resolveLlmConfigFromCtx } from '../../core/llm-config.js'

/** Parsed `MT_ONLY_CHAPTERS` ("1,3"); `undefined` = all chapters. */
export function onlyChapters(
  env: Record<string, string | undefined> = process.env,
): Set<number> | undefined {
  return chapterSelection(env)
}

/** Paragraph concurrency (`MT_TRANSLATE_CONCURRENCY`, default 1 = slow and gentle). */
export function translateConcurrency(env: Record<string, string | undefined> = process.env) {
  const n = Number(env.MT_TRANSLATE_CONCURRENCY)
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1
}

/** Lines per body-translation request (`MT_TRANSLATE_BLOCK_LINES`, default 6). */
export const DEFAULT_TRANSLATE_BLOCK_LINES = 6

/**
 * Largest block a free-tier model was measured to hold without structural drift. Above it the
 * model drops or duplicates lines, the whole block fails the line check and every block falls
 * back to per-line requests (7-14 calls per 16-line chapter instead of 3).
 */
export const TRANSLATE_BLOCK_LINES_SAFE_MAX = 8

/** Body-translation block size (`MT_TRANSLATE_BLOCK_LINES`, default 6). */
export function translateBlockLines(env: Record<string, string | undefined> = process.env) {
  const n = Number(env.MT_TRANSLATE_BLOCK_LINES)
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_TRANSLATE_BLOCK_LINES
}

/** One `warn` for a block size the free tier cannot hold; `undefined` when the size is safe. */
export function translateBlockLinesWarning(blockLines: number): string | undefined {
  if (blockLines <= TRANSLATE_BLOCK_LINES_SAFE_MAX) return undefined
  return `blockLines=${blockLines} exceeds the measured safe size ${TRANSLATE_BLOCK_LINES_SAFE_MAX}: free-tier models drop or duplicate lines, so every block falls back to per-line requests (7-14 calls per 16-line chapter instead of 3)`
}

/** Output budget of a per-line translation request. */
export const TRANSLATE_MAX_TOKENS_LINE = 2048
/** Output budget of a block (xml) translation request. */
export const TRANSLATE_MAX_TOKENS_BLOCK = 8192
/** Hard ceiling of the resolved output budget. */
export const TRANSLATE_MAX_TOKENS_CAP = 8192

/** Output budget of a translation request when the caller sets none. */
export const DEFAULT_TRANSLATE_MAX_TOKENS = TRANSLATE_MAX_TOKENS_LINE

/** Body-translation knobs a caller may pass; every absent field resolves from config. */
export interface TranslateBodyOptions {
  blockLines?: number
  concurrency?: number
  maxTokens?: number
  terms?: boolean
}

export interface TranslateBodyConfig {
  blockLines: number
  concurrency: number
  maxTokens: number
  /** `undefined` = caller left it to the mode-aware default. */
  terms?: boolean
}

const TRANSLATE_BODY_SETTINGS = 'translate.body'

/** RU-text approximation of one LLM token, used to convert char budgets into token budgets. */
export const TRANSLATE_CHARS_PER_TOKEN = 3.5

const TRANSLATE_BUDGET_SETTINGS = 'translate.budget'

/** Default `translate.budget.maxChars`: model context expressed in RU chars. */
export const DEFAULT_TRANSLATE_BUDGET_MAX_CHARS = 12000

/** Budget of one translate chunk, in chars (the pipeline-facing unit; see plan translation-slots-chunks §4). */
export interface TranslateBudget {
  /** Model context expressed in RU chars. */
  maxChars: number
  /** Thinking-token reserve, chars. */
  thinkReserve: number
  /** Ceiling for all context-slot blocks together, chars. */
  slotsReserve: number
  /** Reserved for the RU reply, chars. */
  outputReserve: number
  /** Fixed prompt overhead in chars (tool-provided; default 0). */
  overheadChars: number
  /** `maxChars − thinkReserve − slotsReserve − outputReserve − overheadChars` (splitter target). */
  chunkChars: number
  /** `min(slotsReserve, chunkChars / 4)` — slots never starve the body. */
  slotsCeiling: number
  /** `chunkChars` — paragraph-aligned hard ceiling of one translated part. */
  partChars: number
}

/** Optional overrides of {@link resolveTranslateBudget}; each field wins over settings/env. */
export interface TranslateBudgetOptions {
  maxChars?: number
  thinkReserve?: number
  slotsReserve?: number
  outputReserve?: number
  /** Fixed prompt overhead in chars, subtracted from `chunkChars`. Default 0. */
  overheadChars?: number
}

function budgetSetting(settings: Record<string, unknown>, name: string): number | undefined {
  const key = `${TRANSLATE_BUDGET_SETTINGS}.${name}`
  const raw = settings[key]
  if (raw === undefined || raw === null || raw === '') return undefined
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(
      `Invalid settings.${key}: expected a positive integer, got ${JSON.stringify(raw)}`,
    )
  }
  return n
}

/** Env layer: only an explicitly set, valid variable applies (silent fallback like the body envs). */
function budgetEnv(env: Record<string, string | undefined>, name: string): number | undefined {
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return undefined
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1 ? n : undefined
}

/**
 * Resolves the per-model translate budget (plan translation-slots-chunks §4).
 *
 * Precedence per field, first defined wins: tool option > mt.json `settings.translate.budget.*`
 * > env `MT_TRANSLATE_BUDGET_*` > default. Wait — settings beat env here (budget keys are
 * per-model operator config; env is the quick override below them). An invalid settings value
 * throws naming `settings.translate.budget.<key>`; an invalid env value falls back silently.
 *
 * Defaults: `maxChars` 12000; `thinkReserve` `estimateReasoningReserve(model)` in chars (0 when
 * no model resolves); `slotsReserve` 25% of `maxChars`; `outputReserve` `maxChars / 2`.
 */
export function resolveTranslateBudget(
  ctx: ToolContext | undefined,
  options: TranslateBudgetOptions = {},
): TranslateBudget {
  const { settings, env } = readCtx(ctx)
  const maxChars =
    options.maxChars ??
    budgetSetting(settings, 'maxChars') ??
    budgetEnv(env, 'MT_TRANSLATE_BUDGET_MAX_CHARS') ??
    DEFAULT_TRANSLATE_BUDGET_MAX_CHARS
  const thinkReserve =
    options.thinkReserve ??
    budgetSetting(settings, 'thinkReserve') ??
    budgetEnv(env, 'MT_TRANSLATE_BUDGET_THINK_RESERVE') ??
    defaultThinkReserveChars(ctx)
  const slotsReserve =
    options.slotsReserve ??
    budgetSetting(settings, 'slotsReserve') ??
    budgetEnv(env, 'MT_TRANSLATE_BUDGET_SLOTS_RESERVE') ??
    Math.floor(maxChars / 4)
  const outputReserve =
    options.outputReserve ??
    budgetSetting(settings, 'outputReserve') ??
    budgetEnv(env, 'MT_TRANSLATE_BUDGET_OUTPUT_RESERVE') ??
    Math.floor(maxChars / 2)
  const overheadChars = options.overheadChars ?? 0
  const chunkChars = Math.max(
    1,
    maxChars - thinkReserve - slotsReserve - outputReserve - overheadChars,
  )
  const slotsCeiling = Math.min(slotsReserve, Math.floor(chunkChars / 4))
  return {
    maxChars,
    thinkReserve,
    slotsReserve,
    outputReserve,
    overheadChars,
    chunkChars,
    slotsCeiling,
    partChars: chunkChars,
  }
}

/** Reasoning reserve of the resolved model, converted to chars; 0 when nothing resolves. */
function defaultThinkReserveChars(ctx: ToolContext | undefined): number {
  if (ctx === undefined) return 0
  try {
    const model = resolveLlmConfigFromCtx(ctx, {
      input: undefined,
      tool: undefined,
      meta: {},
    }).model
    return Math.ceil(estimateReasoningReserve(model) * TRANSLATE_CHARS_PER_TOKEN)
  } catch {
    return 0
  }
}

/**
 * Token budget of all context-slot blocks together, from the resolved budget's
 * {@link TranslateBudget.slotsCeiling} converted at {@link TRANSLATE_CHARS_PER_TOKEN}.
 */
export function resolveSlotsTokenBudget(
  ctx: ToolContext | undefined,
  options: TranslateBudgetOptions = {},
): number {
  const budget = resolveTranslateBudget(ctx, options)
  return Math.max(1, Math.floor(budget.slotsCeiling / TRANSLATE_CHARS_PER_TOKEN))
}

function settingPositiveInt(settings: Record<string, unknown>, name: string): number | undefined {
  const key = `${TRANSLATE_BODY_SETTINGS}.${name}`
  const raw = settings[key]
  if (raw === undefined || raw === null || raw === '') return undefined
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(
      `Invalid settings.${key}: expected a positive integer, got ${JSON.stringify(raw)}`,
    )
  }
  return n
}

function parseConfigBool(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw
  if (typeof raw === 'number') {
    if (raw === 1) return true
    if (raw === 0) return false
    return undefined
  }
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase()
    if (s === 'on' || s === '1' || s === 'true') return true
    if (s === 'off' || s === '0' || s === 'false') return false
  }
  return undefined
}

function settingBool(settings: Record<string, unknown>, name: string): boolean | undefined {
  const key = `${TRANSLATE_BODY_SETTINGS}.${name}`
  const raw = settings[key]
  if (raw === undefined || raw === null || raw === '') return undefined
  const parsed = parseConfigBool(raw)
  if (parsed === undefined) {
    throw new Error(
      `Invalid settings.${key}: expected a boolean or on/off, got ${JSON.stringify(raw)}`,
    )
  }
  return parsed
}

/** Env layer for a positive integer: only an explicitly set variable applies. */
function envPositiveInt(
  env: Record<string, string | undefined>,
  name: string,
  read: () => number,
): number | undefined {
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return undefined
  return read()
}

function envMaxTokens(env: Record<string, string | undefined>): number | undefined {
  const raw = env.MT_TRANSLATE_MAX_TOKENS
  if (raw === undefined || raw.trim() === '') return undefined
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? Math.min(n, TRANSLATE_MAX_TOKENS_CAP) : undefined
}

function envTerms(env: Record<string, string | undefined>): boolean | undefined {
  const raw = env.MT_TRANSLATE_TERMS
  if (raw === undefined || raw.trim() === '') return undefined
  // Historical behaviour: an unrecognised value means on, so a typo cannot change the prompt.
  return parseConfigBool(raw) ?? true
}

/**
 * Resolves the body-translation knobs from the tool options, the environment and mt.json.
 *
 * Precedence per field, first defined wins: tool option > env (`MT_TRANSLATE_*`) >
 * mt.json `settings.translate.body.*` > default. Settings numbers may be numbers or numeric
 * strings; an invalid setting throws naming its key. An invalid env value keeps the historical
 * silent fallback of `translateBlockLines()` / `translateConcurrency()`. `maxTokens` is capped at
 * {@link TRANSLATE_MAX_TOKENS_CAP}; its default depends on the resolved `blockLines`.
 */
export function resolveTranslateBodyConfig(
  ctx: ToolContext | undefined,
  options: TranslateBodyOptions = {},
): TranslateBodyConfig {
  const { settings, env } = readCtx(ctx)
  const settingBlockLines = settingPositiveInt(settings, 'blockLines')
  const settingConcurrency = settingPositiveInt(settings, 'concurrency')
  const settingMaxTokens = settingPositiveInt(settings, 'maxTokens')
  const settingTerms = settingBool(settings, 'terms')
  const envBlockLines = envPositiveInt(env, 'MT_TRANSLATE_BLOCK_LINES', () =>
    translateBlockLines(env),
  )
  const envConcurrency = envPositiveInt(env, 'MT_TRANSLATE_CONCURRENCY', () =>
    translateConcurrency(env),
  )
  const blockLines = options.blockLines ?? envBlockLines ?? settingBlockLines ?? 1
  const concurrency = options.concurrency ?? envConcurrency ?? settingConcurrency ?? 1
  const maxTokensRaw = options.maxTokens ?? envMaxTokens(env) ?? settingMaxTokens
  const maxTokens = Math.min(
    maxTokensRaw ?? (blockLines > 1 ? TRANSLATE_MAX_TOKENS_BLOCK : TRANSLATE_MAX_TOKENS_LINE),
    TRANSLATE_MAX_TOKENS_CAP,
  )
  const terms = options.terms ?? envTerms(env) ?? settingTerms
  return { blockLines, concurrency, maxTokens, terms }
}
