import {
  annotate,
  category,
  defineComposableTool,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  mapConcurrent,
  setVariables,
  tool,
  useCase,
  variableArg,
  withItem,
} from '@mt/core'
import type { ComposableTool, Exchange, Tool, ToolContext } from '@mt/core'
import { PARAGRAPH_MEMO_MAX_ENTRIES } from '../constants.js'
import type { ChunkModeOptions } from '../core/chunk-processor.js'
import { resolveProcessLlm } from '../core/llm-install.js'
import type { LruCache } from '../core/lru-cache.js'
import { createLruCache } from '../core/lru-cache.js'
import { toolStageChain } from '../core/stage-chain.js'
import {
  type TranslateInput,
  type TranslateOutput,
  createTranslateText,
  translateText,
} from '../core/translate-text.js'
import { type ChapterDoc, readChapterDoc, writeChapterDoc } from './chapter-doc.js'
import { withDeclaredArgs } from './composable-args.js'

// ---------------------------------------------------------------------------
// Input / Output types
// ---------------------------------------------------------------------------

export interface TitleTranslatorInput {
  text: string
  targetLang: string
  sourceLang?: string
}

export interface TitleTranslatorOutput {
  text: string
  titleTranslated: boolean
}

export interface ParagraphTranslatorInput {
  text: string
  targetLang: string
  sourceLang?: string
}

export interface ParagraphTranslatorOutput {
  text: string
  paragraphsTranslated: number
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Single place where a translator tool is invoked: every default `translate`
 * slot goes through here instead of hand-building envelopes at each call site.
 */
async function translateVia(
  translator: Tool<TranslateInput, TranslateOutput>,
  req: TranslateInput,
  ex: Exchange<unknown>,
  ctx: ToolContext,
): Promise<TranslateOutput> {
  const res = await translator.invoke(withItem(ex, req), ctx)
  return itemOf(res)
}

function toTranslateInput(
  text: string,
  input: { targetLang: string; sourceLang?: string },
): TranslateInput {
  return { text, targetLang: input.targetLang, sourceLang: input.sourceLang }
}

/**
 * Default `translate` slot when the caller passed none: resolves the process-level
 * LLM backend at invoke time (installed mock via `defineProcess().install(...)`, or
 * the `MT_LLM_TOOL` backend) and falls back to `fallback` when neither applies.
 */
function processTranslateSlot(
  fallback: Tool<TranslateInput, TranslateOutput>,
): Tool<TranslateInput, TranslateOutput> {
  return defineTool<TranslateInput, TranslateOutput>({
    name: 'process-llm-translate',
    version: '1.0.0',
    description:
      'Invoke-time translator resolution: installed process LLM mocks / MT_LLM_TOOL, else the default translator.',
    args: [itemArg({ type: 'object', description: 'chapter text for the resolved translator' })],
    async invoke(env, ctx) {
      const translator = resolveProcessLlm()?.translate ?? fallback
      return translator.invoke(env, ctx)
    },
  })
}

/**
 * Split text into paragraphs separated by double-newlines.
 * Preserves the blank-line structure.
 */
function splitParagraphs(text: string): string[] {
  const raw = text.split(/\n{2,}/)
  return raw.filter((p) => p.trim().length > 0)
}

async function mapState<A, B>(
  env: Exchange<A>,
  fn: (item: A, index: number) => Promise<B>,
): Promise<Exchange<B>> {
  const items = env.items ?? [itemOf(env)]
  const out: B[] = []
  for (let i = 0; i < items.length; i++) {
    out.push(await fn(items[i] as A, i))
  }
  const next = withItem(env, out[0] as B)
  return env.items ? { ...next, items: out } : next
}

// ---------------------------------------------------------------------------
// Tool 1: Title Translator (slots: extract -> translate -> assemble)
// ---------------------------------------------------------------------------

export interface TitleTranslatorState {
  input: TitleTranslatorInput
  /** Where the title came from: frontmatter doc, H1 line, first line, or none. */
  mode: 'doc' | 'h1' | 'first' | 'none'
  doc?: ChapterDoc
  title?: string
  /** Remaining content after the title line (h1 / first modes). */
  rest?: string
  translatedTitle?: string
}

export type TitleTranslatorSlot = 'extract' | 'translate' | 'assemble'

export interface TitleTranslatorOptions {
  /**
   * Translator for the title text. Default: the process-level pick (installed mock /
   * `MT_LLM_TOOL`, see `resolveProcessLlm`), falling back to `translateText`.
   */
  translate?: Tool<TranslateInput, TranslateOutput>
}

const titleExtract = defineTool<TitleTranslatorInput, TitleTranslatorState>({
  name: 'title-translator:extract',
  version: '1.0.0',
  description: 'Finds the chapter title (frontmatter, H1, or first line).',
  args: [itemArg({ type: 'object', description: 'chapter text whose title is extracted' })],
  async invoke(env, _ctx) {
    return mapState(env, async (input) => {
      const base: TitleTranslatorState = { input, mode: 'none' }
      try {
        const doc = readChapterDoc(input.text)
        if (doc.chapter.title.trim()) {
          return { ...base, mode: 'doc', doc, title: doc.chapter.title }
        }
        return base
      } catch {
        // Legacy fallback: regex-based extraction from raw lines.
        const lines = input.text.split('\n')
        for (let i = 0; i < lines.length; i++) {
          const h1 = (lines[i] as string).match(/^#\s+(.+)/)
          if (h1) {
            return {
              ...base,
              mode: 'h1',
              title: h1[1] as string,
              rest: lines.slice(i + 1).join('\n'),
            }
          }
        }
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] as string
          if (line.trim()) {
            return { ...base, mode: 'first', title: line, rest: lines.slice(i + 1).join('\n') }
          }
        }
        return base
      }
    })
  },
})

function titleTranslateSlot(
  translator: Tool<TranslateInput, TranslateOutput>,
): Tool<TitleTranslatorState, TitleTranslatorState> {
  return defineTool<TitleTranslatorState, TitleTranslatorState>({
    name: 'title-translator:translate',
    version: '1.0.0',
    description: 'Translates the extracted title via the configured translator.',
    args: [itemArg({ type: 'object', description: 'state carrying the extracted `title`' })],
    async invoke(env, ctx) {
      return mapState(env, async (state) => {
        if (!state.title) return state
        const out = await translateVia(
          translator,
          toTranslateInput(state.title, state.input),
          env,
          ctx,
        )
        return { ...state, translatedTitle: out.translatedText }
      })
    },
  })
}

/** Stage payload of the assemble chain after the per-state outputs are built. */
type TitlesBuilt = { env: Exchange<TitleTranslatorState>; results: TitleTranslatorOutput[] }

/** Stage: state -> rebuilt chapter text, one output per exchange item. */
const titlesBuildStage = defineStage(
  'build',
  async (env: Exchange<TitleTranslatorState>): Promise<TitlesBuilt> => {
    const states = env.items ?? [itemOf(env)]
    const results: TitleTranslatorOutput[] = []
    for (const state of states) {
      const translated = state.translatedTitle?.trim()
      if (state.mode === 'doc' && state.doc && translated) {
        const chapter = state.doc.chapter.toChapter()
        chapter.title = translated
        results.push({
          text: await writeChapterDoc({
            ...state.doc,
            chapter,
          }),
          titleTranslated: true,
        })
      } else if ((state.mode === 'h1' || state.mode === 'first') && translated) {
        const rebuilt = `${translated}\n${state.rest ?? ''}`
        results.push({
          text: state.mode === 'h1' ? `# ${rebuilt}` : rebuilt,
          titleTranslated: true,
        })
      } else {
        results.push({ text: state.input.text, titleTranslated: false })
      }
    }
    return { env, results }
  },
)

/** Stage: the rebuilt texts plus the `titleTranslated` / `count` variables. */
const titlesRecordStage = defineStage('record', (s: TitlesBuilt) => {
  const anyTranslated = s.results.some((r) => r.titleTranslated)
  const next = withItem(
    s.env,
    (s.env.items ? s.results : (s.results[0] as TitleTranslatorOutput)) as TitleTranslatorOutput,
  )
  return setVariables(next, {
    titleTranslated: s.env.items ? s.results.map((r) => r.titleTranslated) : anyTranslated,
    count: s.results.length,
  })
})

/**
 * `title-translator:assemble` stages: `build` → `record`. A metric sees the document
 * serialization separately from the variables the slot records.
 */
export const titleAssembleStages = [titlesBuildStage, titlesRecordStage] as const

const titleAssemble = defineTool<TitleTranslatorState, TitleTranslatorOutput>({
  name: 'title-translator:assemble',
  version: '1.0.0',
  description: 'Rebuilds the chapter with the translated title.',
  args: [
    itemArg({ type: 'object', description: 'state with the translated title' }),
    variableArg({ name: 'titleTranslated', direction: 'out', description: 'true when translated' }),
    variableArg({ name: 'count', direction: 'out', description: 'processed title count' }),
  ],
  invoke: (env, ctx) =>
    toolStageChain<Exchange<TitleTranslatorState>, Exchange<TitleTranslatorOutput>, ToolContext>(
      'title-translator:assemble',
      ctx,
      env.id,
      ...titleAssembleStages,
    )(env, ctx),
})

/**
 * Composable title translator: slots `extract -> translate -> assemble`.
 * `.with({ translate: myTool })` swaps the translator for the whole tool.
 */
export function createTitleTranslator(
  options: TitleTranslatorOptions = {},
): ComposableTool<TitleTranslatorInput, TitleTranslatorOutput, TitleTranslatorSlot> {
  return annotate(
    withDeclaredArgs(
      defineComposableTool<TitleTranslatorInput, TitleTranslatorOutput, TitleTranslatorSlot>({
        name: 'title-translator',
        version: '1.0.0',
        description:
          'Translates chapter titles. Reads from frontmatter or H1 heading. ' +
          'Composable: slots extract/translate/assemble; swap the translator via `.with({ translate })`.',
        slots: {
          extract: titleExtract as Tool<never, unknown>,
          translate: titleTranslateSlot(
            options.translate ?? processTranslateSlot(translateText),
          ) as Tool<never, unknown>,
          assemble: titleAssemble as Tool<never, unknown>,
        },
      }),
      [
        itemArg({ type: 'object', description: 'chapter markdown, or a batch of them' }),
        variableArg({
          name: 'titleTranslated',
          direction: 'out',
          description: 'true when translated (array for a batch)',
        }),
        variableArg({ name: 'count', direction: 'out', description: 'processed title count' }),
      ],
    ),
    tool('TL241', {
      name: 'title-translator',
      description: 'Translates chapter titles through composable slots.',
      refs: ['UC059'],
    }),
    useCase('UC059'),
    category(['translator']),
  )
}

export const titleTranslator = createTitleTranslator()

// ---------------------------------------------------------------------------
// Tool 2: Paragraph Translator (slots: split -> translate -> assemble)
// ---------------------------------------------------------------------------

export interface ParagraphTranslatorState {
  input: ParagraphTranslatorInput
  /** true when chapter-doc parsing failed and raw paragraph splitting was used. */
  legacy: boolean
  doc?: ChapterDoc
  paragraphs: string[]
  translated?: string[]
}

export type ParagraphTranslatorSlot = 'split' | 'translate' | 'assemble'

export interface ParagraphTranslatorOptions extends ChunkModeOptions {
  /**
   * Translator for each paragraph. Default: the process-level pick (installed mock /
   * `MT_LLM_TOOL`, see `resolveProcessLlm`), falling back to `translateText` - or, when
   * `chunkMode` is `chunk`/`auto`, a `createTranslateText` with the same chunk options,
   * so a paragraph larger than the model budget is split, translated and merged. Chunk
   * options are ignored when a custom `translate` is given (build it with
   * `createTranslateText({ chunkMode })` instead).
   */
  translate?: Tool<TranslateInput, TranslateOutput>
  /** Backend of the chunking default translator. Default: `router`. */
  backend?: 'router' | 'llm'
  /**
   * Max paragraphs translated concurrently (bounded, output order preserved).
   * Default: 4.
   */
  concurrency?: number
}

function paragraphMemoKey(
  req: TranslateInput,
  translator: Tool<TranslateInput, TranslateOutput>,
): string {
  return JSON.stringify([req.text, req.targetLang, req.sourceLang ?? null, translator.name])
}

async function* asAsync<T>(items: readonly T[]): AsyncIterable<T> {
  yield* items
}

const paragraphSplit = defineTool<ParagraphTranslatorInput, ParagraphTranslatorState>({
  name: 'paragraph-translator:split',
  version: '1.0.0',
  description: 'Splits the chapter body into paragraph texts.',
  args: [itemArg({ type: 'object', description: 'chapter markdown whose body is split' })],
  async invoke(env, _ctx) {
    const input = itemOf(env)
    try {
      const doc = readChapterDoc(input.text)
      return withItem(env, {
        input,
        legacy: false,
        doc,
        paragraphs: doc
          .chapterTree()
          .paragraphs()
          .map((paragraph) => paragraph.lines.map((line) => line.text).join(' ')),
      })
    } catch {
      return withItem(env, { input, legacy: true, paragraphs: splitParagraphs(input.text) })
    }
  },
})

/**
 * Chain input of the translate slot: the envelope plus what one tool instance owns (its
 * translator, memo and concurrency), so a single module-level chain backs every instance.
 */
type ParagraphTranslateRun = {
  env: Exchange<ParagraphTranslatorState>
  translator: Tool<TranslateInput, TranslateOutput>
  memo: LruCache | undefined
  concurrency: number
}
/** Stage payload after the paragraphs have been translated. */
type ParagraphTranslateDone = ParagraphTranslateRun & { translated: string[] }

/** Stage: bounded-concurrent paragraph translation, memo-backed so retries skip hits. */
const paragraphsTranslateStage = defineStage(
  'translate',
  async (s: ParagraphTranslateRun, ctx: ToolContext): Promise<ParagraphTranslateDone> => {
    const state = itemOf(s.env)
    const translated: string[] = []
    for await (const text of mapConcurrent(
      asAsync(state.paragraphs),
      s.concurrency,
      async (para) => {
        const req = toTranslateInput(para, state.input)
        const key = s.memo ? paragraphMemoKey(req, s.translator) : undefined
        if (s.memo && key !== undefined) {
          const hit = s.memo.get(key)
          if (hit !== undefined) return hit
        }
        const out = await translateVia(s.translator, req, s.env, ctx)
        if (s.memo && key !== undefined) s.memo.set(key, out.translatedText)
        return out.translatedText
      },
    )) {
      translated.push(text)
    }
    return { ...s, translated }
  },
)

/** Stage: the translated texts merged into the state item. */
const paragraphsTranslateRecordStage = defineStage('record', (s: ParagraphTranslateDone) =>
  withItem(s.env, { ...itemOf(s.env), translated: s.translated }),
)

/**
 * `paragraph-translator:translate` stages: `translate` → `record`, so the whole model loop of
 * one chapter is one timed stage instead of an opaque slot invoke.
 */
export const paragraphTranslateStages = [
  paragraphsTranslateStage,
  paragraphsTranslateRecordStage,
] as const

function paragraphTranslateSlot(
  translator: Tool<TranslateInput, TranslateOutput>,
  options: { concurrency?: number } = {},
): Tool<ParagraphTranslatorState, ParagraphTranslatorState> {
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 4))
  // Per-paragraph memo, lifetime of this tool instance: the runner's retry re-invokes
  // the whole slot, so a memo hit means the paragraph is not re-translated (retry only
  // pays for paragraphs that failed). Skipped for non-idempotent translators.
  const memo =
    translator.idempotent === false
      ? undefined
      : createLruCache({ maxEntries: PARAGRAPH_MEMO_MAX_ENTRIES })
  return defineTool<ParagraphTranslatorState, ParagraphTranslatorState>({
    name: 'paragraph-translator:translate',
    version: '1.1.0',
    description:
      'Translates every paragraph via the configured translator (bounded concurrency, ' +
      'per-paragraph memo so retries skip already-translated paragraphs).',
    args: [itemArg({ type: 'object', description: 'state carrying `paragraphs` + input' })],
    invoke: (env, ctx) =>
      toolStageChain<ParagraphTranslateRun, Exchange<ParagraphTranslatorState>, ToolContext>(
        'paragraph-translator:translate',
        ctx,
        env.id,
        ...paragraphTranslateStages,
      )({ env, translator, memo, concurrency }, ctx),
  })
}

/** Stage payload of the assemble chain after the chapter text is rebuilt. */
type ParagraphsAssembled = {
  env: Exchange<ParagraphTranslatorState>
  output: ParagraphTranslatorOutput
}

/** Stage: translated paragraphs -> chapter text (frontmatter kept through the doc). */
const paragraphsRebuildStage = defineStage(
  'rebuild',
  async (env: Exchange<ParagraphTranslatorState>): Promise<ParagraphsAssembled> => {
    const state = itemOf(env)
    const translated = state.translated ?? []
    let text = translated.join('\n\n')
    if (!state.legacy && state.doc) {
      const chapter = state.doc.chapter.toChapter()
      chapter.content = text
      text = await writeChapterDoc({ ...state.doc, chapter })
    }
    return { env, output: { text, paragraphsTranslated: translated.length } }
  },
)

/** Stage: the output item plus the `paragraphsTranslated` variable. */
const paragraphsRecordStage = defineStage('record', (s: ParagraphsAssembled) =>
  setVariables(withItem(s.env, s.output), {
    paragraphsTranslated: s.output.paragraphsTranslated,
  }),
)

/**
 * `paragraph-translator:assemble` stages: `rebuild` → `record`.
 */
export const paragraphAssembleStages = [paragraphsRebuildStage, paragraphsRecordStage] as const

const paragraphAssemble = defineTool<ParagraphTranslatorState, ParagraphTranslatorOutput>({
  name: 'paragraph-translator:assemble',
  version: '1.0.0',
  description: 'Rebuilds the chapter with the translated paragraphs.',
  args: [
    itemArg({ type: 'object', description: 'state with the translated paragraphs' }),
    variableArg({
      name: 'paragraphsTranslated',
      direction: 'out',
      description: 'translated paragraph count',
    }),
  ],
  invoke: (env, ctx) =>
    toolStageChain<
      Exchange<ParagraphTranslatorState>,
      Exchange<ParagraphTranslatorOutput>,
      ToolContext
    >(
      'paragraph-translator:assemble',
      ctx,
      env.id,
      ...paragraphAssembleStages,
    )(env, ctx),
})

function defaultParagraphTranslator(
  options: ParagraphTranslatorOptions,
): Tool<TranslateInput, TranslateOutput> {
  if (!options.chunkMode || options.chunkMode === 'shrink') return translateText
  return createTranslateText({
    backend: options.backend,
    chunkMode: options.chunkMode,
    outputReserve: options.outputReserve,
    reserve: options.reserve,
    splitUnit: options.splitUnit,
    chunkConcurrency: options.chunkConcurrency,
  })
}

/**
 * Composable paragraph translator: slots `split -> translate -> assemble`.
 * `.with({ translate: myTool })` swaps the translator for the whole tool.
 */
export function createParagraphTranslator(
  options: ParagraphTranslatorOptions = {},
): ComposableTool<ParagraphTranslatorInput, ParagraphTranslatorOutput, ParagraphTranslatorSlot> {
  return annotate(
    withDeclaredArgs(
      defineComposableTool<
        ParagraphTranslatorInput,
        ParagraphTranslatorOutput,
        ParagraphTranslatorSlot
      >({
        name: 'paragraph-translator',
        version: '1.1.0',
        description:
          'Translates chapter body paragraphs. Preserves paragraph structure. ' +
          'Composable: slots split/translate/assemble; swap the translator via `.with({ translate })`.',
        slots: {
          split: paragraphSplit as Tool<never, unknown>,
          translate: paragraphTranslateSlot(
            options.translate ?? processTranslateSlot(defaultParagraphTranslator(options)),
            { concurrency: options.concurrency },
          ) as Tool<never, unknown>,
          assemble: paragraphAssemble as Tool<never, unknown>,
        },
      }),
      [
        itemArg({
          type: 'object',
          description: '`{ text, targetLang, sourceLang? }` chapter markdown, or a batch of them',
        }),
        variableArg({
          name: 'paragraphsTranslated',
          type: 'number',
          direction: 'out',
          description: 'number of translated paragraphs',
        }),
      ],
    ),
    tool('TL225', {
      name: 'paragraph-translator',
      description: 'Translates chapter paragraphs while preserving structure.',
      refs: ['UC060'],
    }),
    useCase('UC060'),
    category(['translator']),
  )
}

export const paragraphTranslator = createParagraphTranslator()
