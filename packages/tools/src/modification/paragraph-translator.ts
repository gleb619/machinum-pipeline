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
import {
  processTranslateSlot,
  splitParagraphs,
  toTranslateInput,
  translateVia,
} from './translator-common.js'

export interface ParagraphTranslatorInput {
  text: string
  targetLang: string
  sourceLang?: string
}

export interface ParagraphTranslatorOutput {
  text: string
  paragraphsTranslated: number
}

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
