import {
  category,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  registry,
  setVariables,
  tool,
  useCase,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, Splitter, SplitterContext, Stage, Tool, ToolContext } from '@mt/core'
import {
  CHARS_PER_TOKEN_HEURISTIC,
  type TokenCountFn,
  type TokenSplitStrategy,
  heuristicTokenCount,
  paragraphStrategy,
  sentenceStrategy,
  splitReadableParts,
  whitespaceStrategy,
} from '@mt/core'
import { DEFAULT_MAX_TOKENS, SERIES_SPLIT_TARGET_CHARS } from '@mt/core'
import { toolStageChain } from '../core/stage-chain.js'
import {
  type ChapterDoc,
  type ChapterDocNode,
  readChapterDoc,
  writeChapterDoc,
} from '../modification/chapter-doc.js'
import { resolveTunedNum } from '../resolve-constants.js'

export {
  DEFAULT_CHUNK_TARGET,
  type BalancedLineStrategyOptions,
  type BalancedStrategyOptions,
  type LineStrategyOptions,
  type ParagraphStrategyOptions,
  type SentenceStrategyOptions,
  type TokenCountFn,
  type TokenSplitStrategy,
  type WhitespaceStrategyOptions,
  balanceText,
  balancedLineStrategy,
  balancedStrategy,
  heuristicTokenCount,
  lineStrategy,
  overlap,
  paragraphStrategy,
  rebalance,
  rebalanceLines,
  sentenceStrategy,
  singleStrategy,
  splitLineUnits,
  splitParagraphUnits,
  splitReadableParts,
  splitSentenceUnits,
  whitespaceStrategy,
} from '@mt/core'
export { DEFAULT_MAX_TOKENS } from '@mt/core'

/**
 * Count tokens using gpt-tokenizer if available, otherwise use heuristic.
 */
export async function countTokens(text: string): Promise<number> {
  try {
    const { encode } = await import('gpt-tokenizer')
    return encode(text).length
  } catch {
    return heuristicTokenCount(text)
  }
}

export interface TokenSplitterOptions {
  strategy: TokenSplitStrategy
  maxTokens?: number
}

interface FallbackLevel {
  name: string
  split(text: string): string[] | Promise<string[]>
}

/**
 * Finer-grained passes applied to a chunk a strategy left above the limit, in order.
 * A level makes no progress when it returns the chunk unchanged; the next one runs then.
 * `sentenceStrategy` is char-based, so the token budget is converted with the same
 * heuristic the built-in strategies use for their default counters.
 */
function fallbackLevels(limit: number): FallbackLevel[] {
  return [
    { name: 'paragraph', split: (text) => paragraphStrategy({ targetTokens: limit }).split(text) },
    {
      name: 'sentence',
      split: (text) =>
        sentenceStrategy({ maxChars: limit * CHARS_PER_TOKEN_HEURISTIC }).split(text),
    },
    { name: 'whitespace', split: (text) => whitespaceStrategy({ maxTokens: limit }).split(text) },
  ]
}

/**
 * Re-split an over-limit chunk through `levels`, keeping the first level that makes
 * progress and repeating the finer levels on its output. A single word wider than the
 * limit is the only piece allowed to stay over it.
 */
async function refineOversizedChunk(
  chunk: string,
  limit: number,
  levels: FallbackLevel[],
  used: Set<string>,
): Promise<string[]> {
  let pieces = [chunk]

  for (const level of levels) {
    const next: string[] = []
    let progressed = false
    let allFit = true

    for (const piece of pieces) {
      if ((await countTokens(piece)) <= limit) {
        next.push(piece)
        continue
      }
      allFit = false
      const parts = await level.split(piece)
      if (parts.length > 1) {
        progressed = true
        next.push(...parts)
      } else {
        next.push(piece)
      }
    }

    pieces = next
    if (progressed) used.add(level.name)
    if (allFit) break
  }

  return pieces
}

export interface TokenSplitter extends Tool<string, string[]> {
  with(overrides: Partial<TokenSplitterOptions>): TokenSplitter
}

/** One envelope fed to the chain, kept as its own chunk group so output order is input order. */
interface SplitGroup {
  input: string
  /** Chunks produced for this input; the input itself while it still fits the limit. */
  chunks: string[]
  /** True when the input exceeded the limit, so `split` and `fallback` own `chunks`. */
  oversized: boolean
}

/** Payload threaded through the `token-splitter` chain, built by the `detect` stage. */
interface TokenSplitState {
  env: Exchange<string>
  /** Token ceiling per chunk (`maxTokens` option or the `DEFAULT_MAX_TOKENS` chain). */
  limit: number
  /** Envelopes in the run, for the `split` variable. */
  inputCount: number
  groups: SplitGroup[]
  /** Strategy and fallback levels that actually cut something; reaches `strategy`. */
  used: Set<string>
}

/**
 * The strategy pipeline as named stages: `detect` (resolve the limit, find oversized inputs)
 * → `split` (the configured strategy) → `fallback` (the finer paragraph → sentence →
 * whitespace passes over chunks the strategy left too big) → `emit` (chunks + variables).
 * Keeping `fallback` a stage of its own makes the oversized-chunk path visible to stage
 * interceptors, which is what the split-quality metrics need.
 */
function tokenSplitStages(
  strategy: TokenSplitStrategy,
  maxTokens: number | undefined,
): [
  Stage<Exchange<string>, TokenSplitState, ToolContext>,
  Stage<TokenSplitState, TokenSplitState, ToolContext>,
  Stage<TokenSplitState, TokenSplitState, ToolContext>,
  Stage<TokenSplitState, Exchange<string[]>, ToolContext>,
] {
  return [
    defineStage<Exchange<string>, TokenSplitState, ToolContext>('detect', async (env, ctx) => {
      const limit = maxTokens ?? resolveTunedNum('DEFAULT_MAX_TOKENS', DEFAULT_MAX_TOKENS, env, ctx)
      const inputs = env.items ?? [itemOf(env)]
      const used = new Set<string>()
      const groups: SplitGroup[] = []
      for (const input of inputs) {
        if ((await countTokens(input)) <= limit) {
          groups.push({ input, chunks: [input], oversized: false })
          continue
        }
        used.add(strategy.name)
        groups.push({ input, chunks: [], oversized: true })
      }
      return { env, limit, inputCount: inputs.length, groups, used }
    }),
    defineStage<TokenSplitState, TokenSplitState, ToolContext>('split', async (state) => {
      for (const group of state.groups) {
        if (group.oversized) group.chunks = await strategy.split(group.input)
      }
      return state
    }),
    defineStage<TokenSplitState, TokenSplitState, ToolContext>('fallback', async (state) => {
      const levels = fallbackLevels(state.limit)
      for (const group of state.groups) {
        if (!group.oversized) continue
        const chunks: string[] = []
        for (const chunk of group.chunks) {
          if ((await countTokens(chunk)) <= state.limit) {
            chunks.push(chunk)
            continue
          }
          chunks.push(...(await refineOversizedChunk(chunk, state.limit, levels, state.used)))
        }
        group.chunks = chunks
      }
      return state
    }),
    defineStage<TokenSplitState, Exchange<string[]>, ToolContext>('emit', (state) => {
      const chunks = state.groups.flatMap((group) => group.chunks)
      return setVariables(withItem(state.env, chunks), {
        split: chunks.length > state.inputCount,
        chunkCount: chunks.length,
        strategy: state.used.size > 0 ? [...state.used].join('+') : strategy.name,
      })
    }),
  ]
}

export function createTokenSplitter(options: Partial<TokenSplitterOptions> = {}): TokenSplitter {
  const maxTokens = options.maxTokens
  const strategy = options.strategy ?? paragraphStrategy()
  const stages = tokenSplitStages(strategy, maxTokens)

  const base = defineTool<string, string[]>({
    name: 'token-splitter',
    version: '1.0.0',
    description:
      'Splits text into chunks using a pluggable TokenSplitStrategy. Default strategy splits at paragraph boundaries respecting a token limit. Any chunk a strategy leaves above the limit is re-split with a finer built-in fallback chain (paragraph → sentence → whitespace); the `strategy` variable records the path actually used (e.g. `paragraph+sentence`).',
    annotations: [
      tool('TL106', {
        name: 'token-splitter',
        description: 'Splits text into chunks under a token limit.',
        refs: ['UC056'],
      }),
      useCase('UC056'),
      category(['splitter']),
    ],
    args: [
      itemArg({ type: 'string', description: 'text to split into token-bounded chunks' }),
      variableArg({
        name: 'split',
        type: 'boolean',
        direction: 'out',
        description: 'true when the input was split into more than one chunk',
      }),
      variableArg({
        name: 'chunkCount',
        type: 'number',
        direction: 'out',
        description: 'number of chunks produced',
      }),
      variableArg({
        name: 'strategy',
        type: 'string',
        direction: 'out',
        description: 'split strategy path actually used, e.g. paragraph+sentence',
      }),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string[]>> {
      const chain = toolStageChain<Exchange<string>, Exchange<string[]>, ToolContext>(
        'token-splitter',
        ctx,
        env.id,
        ...stages,
      )
      return chain(env, ctx)
    },
  })

  return Object.assign(base, {
    with(overrides: Partial<TokenSplitterOptions>): TokenSplitter {
      return createTokenSplitter({ maxTokens, strategy, ...overrides })
    },
  })
}

/**
 * Decorator-style helper: swap the strategy on a token splitter.
 */
export function withStrategy(tool: TokenSplitter, strategy: TokenSplitStrategy): TokenSplitter {
  if (typeof tool.with !== 'function') {
    throw new Error(`Tool '${tool.name}' does not support strategy overrides`)
  }
  return tool.with({ strategy })
}

/**
 * Default token splitter: paragraph strategy, ~12000 token upper bound.
 */
export const tokenSplitter = createTokenSplitter()

// ---------------------------------------------------------------------------
// Series split
// ---------------------------------------------------------------------------

export interface SeriesSplitOptions {
  /**
   * Number of parts to produce when the chapter passes the split condition. Omit to use the
   * balanced strategy (SERIES_SPLIT_STRATEGY 'balanced'): only chapters whose meaningful
   * body exceeds `targetChars` are split, into parts of approximately `targetChars` each.
   */
  parts?: number
  /**
   * Balanced-strategy target: meaningful body size in characters per part
   * (default SERIES_SPLIT_TARGET_CHARS). Chapters at or below the target stay whole.
   */
  targetChars?: number
  /**
   * Override the default readability gate. Returning false always leaves the original
   * markdown intact; returning true still cannot cut a sentence, so the result may contain
   * fewer parts when the chapter is too short.
   */
  shouldSplit?: (doc: ChapterDoc) => boolean
}

interface SeriesSplitResult {
  parts: string[]
  split: boolean
  series?: string
}

/**
 * Balanced default: split only bodies larger than the target, into
 * ceil(bodyChars / target) parts of approximately equal size. An explicit
 * `parts` option keeps the fixed-part-count behavior.
 */
function resolveParts(
  bodyChars: number,
  options: SeriesSplitOptions,
  env: Exchange<unknown>,
  ctx?: SplitterContext,
): number {
  if (options.parts !== undefined) {
    const parts = options.parts
    return Number.isFinite(parts) && parts > 1 ? Math.floor(parts) : 0
  }
  const target =
    options.targetChars ??
    resolveTunedNum(
      'SERIES_SPLIT_TARGET_CHARS',
      SERIES_SPLIT_TARGET_CHARS,
      env,
      ctx as ToolContext | undefined,
    )
  if (!Number.isFinite(target) || target < 1 || bodyChars <= target) return 0
  return Math.max(2, Math.ceil(bodyChars / target))
}

function isDecorativeLine(line: string): boolean {
  return /^[-*_=~]{3,}$/.test(line.trim())
}

function meaningfulBody(doc: ChapterDocNode): string[] {
  return doc
    .chapterTree()
    .paragraphs()
    .map((paragraph) =>
      paragraph.lines
        .map((line) => line.text)
        .filter((line) => line.trim().length > 0 && !isDecorativeLine(line))
        .join('\n'),
    )
    .filter((text) => text.length > 0)
}

function chapterBody(doc: ChapterDocNode): string {
  return meaningfulBody(doc).join('\n\n')
}

/** Chapter document handed to the `series-split` chain, before any stage has run. */
interface SeriesSource {
  markdown: string
  options: SeriesSplitOptions
  env: Exchange<unknown>
}
interface SeriesDoc extends SeriesSource {
  doc: ChapterDocNode
}
interface SeriesBody extends SeriesDoc {
  /** Meaningful body (no frontmatter, headings or decorative lines), as `emit` sees it. */
  body: string
}
interface SeriesPlan extends SeriesBody {
  /** Parts to cut the body into; `< 2` (tiny body, or a denied `shouldSplit`) keeps it whole. */
  target: number
}
interface SeriesCut extends SeriesPlan {
  /** Body pieces; empty when the chapter stays whole. */
  pieces: string[]
}

/**
 * The series pipeline as named stages: `parse` (chapter doc) → `body` (meaningful text) →
 * `plan` (part count and the `shouldSplit` gate) → `partition` (sentence-safe pieces) →
 * `emit` (numbered part documents). Both the `series://` splitter and the `series-split` tool
 * run it, so a checkpoint or metric can tell which phase of a split a run reached.
 */
const seriesSplitStages: [
  Stage<SeriesSource, SeriesDoc, SplitterContext | undefined>,
  Stage<SeriesDoc, SeriesBody, SplitterContext | undefined>,
  Stage<SeriesBody, SeriesPlan, SplitterContext | undefined>,
  Stage<SeriesPlan, SeriesCut, SplitterContext | undefined>,
  Stage<SeriesCut, SeriesSplitResult, SplitterContext | undefined>,
] = [
  defineStage<SeriesSource, SeriesDoc, SplitterContext | undefined>('parse', (source) => ({
    ...source,
    doc: readChapterDoc(source.markdown),
  })),
  defineStage<SeriesDoc, SeriesBody, SplitterContext | undefined>('body', (parsed) => ({
    ...parsed,
    body: chapterBody(parsed.doc),
  })),
  defineStage<SeriesBody, SeriesPlan, SplitterContext | undefined>('plan', (s, ctx) => {
    const parts = resolveParts(s.body.length, s.options, s.env, ctx)
    const denied = parts >= 2 && s.options.shouldSplit && !s.options.shouldSplit(s.doc)
    return { ...s, target: parts < 2 || denied ? 0 : parts }
  }),
  defineStage<SeriesPlan, SeriesCut, SplitterContext | undefined>('partition', (s) => ({
    ...s,
    // Paragraph-first, sentence-safe partition from core text-split (balanced: each part gets
    // approximately body.length / target characters). The last sentence of a piece always
    // stays whole, and whole paragraphs are preferred when there are enough.
    pieces: s.target < 2 ? [] : splitReadableParts(s.body, s.target),
  })),
  defineStage<SeriesCut, SeriesSplitResult, SplitterContext | undefined>('emit', async (s) => {
    if (s.pieces.length < 2) return { parts: [s.markdown], split: false }
    const series = s.doc.series ?? s.doc.chapter.title
    const parts = await Promise.all(
      s.pieces.map((piece, index) => {
        const chapter = s.doc.chapter.toChapter()
        chapter.title = `${s.doc.chapter.title} ${index + 1}`
        chapter.content = piece
        return writeChapterDoc({
          number: s.doc.number,
          series,
          warnings: s.doc.warnings.map((warning) => ({ ...warning })),
          meta: s.doc.meta ? { ...s.doc.meta } : undefined,
          chapter,
        })
      }),
    )
    return { parts, split: true, series }
  }),
]

async function splitSeriesMarkdown(
  markdown: string,
  options: SeriesSplitOptions,
  env: Exchange<unknown>,
  ctx?: SplitterContext,
): Promise<SeriesSplitResult> {
  const chain = toolStageChain<SeriesSource, SeriesSplitResult, SplitterContext | undefined>(
    'series-split',
    ctx,
    env.id,
    ...seriesSplitStages,
  )
  return chain({ markdown, options, env }, ctx)
}

function textItem(env: Exchange<unknown>): string {
  const payload = itemOf(env)
  if (typeof payload !== 'string') {
    throw new Error('seriesSplitter: item must be a string')
  }
  return payload
}

/**
 * Create the chapter-document → series-parts splitter used by
 * `.subflow('series://', pipeline)` / `.subflow('#series', pipeline)`.
 *
 * The source markdown is parsed with `readChapterDoc`; each part is rebuilt as a new
 * `ChapterDoc` with a numbered title and `series` frontmatter, then serialized with
 * `writeChapterDoc`. The partition is paragraph-first and sentence-safe (delegated to
 * `splitReadableParts` in core text-split), so a sentence is never cut in half. Chapters that
 * do not pass the condition are returned unchanged as a single item.
 *
 * Default condition (balanced strategy): the meaningful body must exceed
 * `targetChars` (default `SERIES_SPLIT_TARGET_CHARS`, tunable via the `constants` chain),
 * and the part count is derived as `ceil(bodyChars / targetChars)` so the parts are
 * approximately equal in size. Pass an explicit `parts` to split into a fixed number of
 * parts instead.
 */
export function createSeriesSplitter(options: SeriesSplitOptions = {}): Splitter<string> {
  return {
    name: 'series-splitter',
    async split(env, ctx) {
      const result = await splitSeriesMarkdown(textItem(env), options, env, ctx)
      return result.parts
    },
  }
}

export const seriesSplitter = createSeriesSplitter()

/**
 * Backward-compatible tool form. Reuses the splitter logic and records `series` +
 * `partCount` variables only when a split actually happened.
 */
export function createSeriesSplitTool(options: SeriesSplitOptions = {}) {
  return defineTool<string, string[]>({
    name: 'series-split',
    version: '1.0.0',
    description:
      'Split a large chapter document into numbered series parts with series frontmatter.',
    annotations: [
      tool('TL233', {
        name: 'series-split',
        description: 'Splits a large chapter document into numbered series parts.',
        refs: ['UC056'],
      }),
      useCase('UC056'),
      category(['splitter']),
    ],
    args: [
      itemArg({ type: 'string', description: 'chapter document markdown to split into parts' }),
      variableArg({
        name: 'series',
        type: 'string',
        direction: 'out',
        description: 'series name written to the parts, set only when a split happened',
      }),
      variableArg({
        name: 'partCount',
        type: 'number',
        direction: 'out',
        description: 'number of series parts produced, set only when a split happened',
      }),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string[]>> {
      const result = await splitSeriesMarkdown(textItem(env), options, env, ctx)
      const output = withItem(env, result.parts)
      if (!result.split || result.series === undefined) return output
      return setVariables(output, {
        series: result.series,
        partCount: result.parts.length,
      })
    },
  })
}

export const seriesSplitTool = createSeriesSplitTool()

registry.registerSplitter('series', seriesSplitter)
