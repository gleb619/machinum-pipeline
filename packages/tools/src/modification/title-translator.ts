import {
  annotate,
  category,
  defineComposableTool,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  setVariables,
  tool,
  useCase,
  variableArg,
  withItem,
} from '@mt/core'
import type { ComposableTool, Exchange, Tool, ToolContext } from '@mt/core'
import { toolStageChain } from '../core/stage-chain.js'
import type { TranslateInput, TranslateOutput } from '../core/translate-text.js'
import { translateText } from '../core/translate-text.js'
import { type ChapterDoc, readChapterDoc, writeChapterDoc } from './chapter-doc.js'
import { withDeclaredArgs } from './composable-args.js'
import {
  mapState,
  processTranslateSlot,
  toTranslateInput,
  translateVia,
} from './translator-common.js'

export interface TitleTranslatorInput {
  text: string
  targetLang: string
  sourceLang?: string
}

export interface TitleTranslatorOutput {
  text: string
  titleTranslated: boolean
}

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
