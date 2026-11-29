import {
  category,
  defineTool,
  itemArg,
  itemOf,
  setVariable,
  tool,
  useCase,
  variableArg,
  withItem,
} from '@mt/core'
import type { Tool } from '@mt/core'
import { resolveProcessLlm } from '../../core/llm-install.js'
import type { TranslateInput, TranslateOutput } from '../../core/translate-text.js'
import { LineParityError, lintLineParity } from '../../verification/line-parity-linter.js'
import type { SchemaDocLlmCall } from '../schema/llm.js'
import { tagTerms } from '../term-tagger.js'
import { buildTranslationPrompt, translateTermsEnabled } from '../translation-prompt.js'
import type { TranslateWorkMode } from '../translation-prompt.js'
import { ask } from './ask.js'
import { loadGlossaryOrEmpty } from './slots.js'

// Glossary-aware chapter title translation.

export const TITLE_RULES = [
  'The text is a chapter title: keep the chapter number, translate the word "Chapter" as "Глава".',
  'Output the title on a single line.',
]

export interface GlossaryTitleTranslatorOptions {
  /**
   * LLM backend. Optional: an explicit `call` always wins; when omitted, the process-level
   * pick is used at invoke time (`resolveProcessLlm()?.schemaCall`), exactly like
   * {@link runPromptWithRetry}. Without either the tool throws instead of falling back.
   */
  call?: SchemaDocLlmCall
  /** Directory with `glossary.json`. */
  chaptersDir: string
  /** Extra prompt rules. Default: {@link TITLE_RULES}. */
  rules?: string[]
  /** Work mode of the translation prompt. Default: `'plain'` (backward compatible). */
  mode?: TranslateWorkMode
}

/**
 * Glossary-aware title translator for `createTitleTranslator({ translate })`: plain text in,
 * RU text out. A reply that fails the line check throws a retryable {@link LineParityError}.
 */
export function createGlossaryTitleTranslator(
  options: GlossaryTitleTranslatorOptions,
): Tool<TranslateInput, TranslateOutput> {
  return defineTool<TranslateInput, TranslateOutput>({
    name: 'glossary-title-translate',
    version: '1.2.0',
    description:
      'Translates a chapter title through the picked LLM with glossary hints (optional work mode).',
    args: [
      itemArg({
        type: 'object',
        description: 'translation input `{ text, targetLang }` (TranslateInput)',
      }),
    ],
    async invoke(env, ctx) {
      const call = options.call ?? resolveProcessLlm()?.schemaCall
      if (call === undefined) {
        throw new Error(
          'createGlossaryTitleTranslator: no LLM backend - pass `call` or install a process LLM provider',
        )
      }
      const title = itemOf(env).text
      const glossary = await loadGlossaryOrEmpty(options.chaptersDir)
      const prompt = buildTranslationPrompt({
        text: tagTerms(title, glossary),
        glossary,
        extraRules: options.rules ?? TITLE_RULES,
        mode: options.mode,
        terms: translateTermsEnabled(),
      })
      const ru = await ask(call, prompt.systemPrompt, prompt.userPrompt, ctx, options.mode)
      const verdict = lintLineParity(title, ru, { cyrillicSeverity: 'error' })
      if (!verdict.ok) throw new LineParityError(verdict)
      return withItem(env, { translatedText: ru })
    },
  })
}

/** Batch of tagged chapters -> title inputs for `titleTranslator`; chapters stay in variable `chapters`. */
export const chaptersToTitleInputs = defineTool<
  string[],
  { text: string; targetLang: string; sourceLang?: string }
>({
  name: 'chapters-to-title-inputs',
  version: '1.0.0',
  description:
    'Stashes the tagged chapters in a variable and emits one "# title" text per chapter.',
  annotations: [
    tool('TL207', {
      name: 'chapters-to-title-inputs',
      description: 'Emits one title input per chapter for batch translation.',
      refs: ['UC059'],
    }),
    useCase('UC059'),
    category(['pipeline']),
  ],
  args: [
    itemArg({
      type: 'array',
      description: 'tagged chapter markdown batch (`item` or `items`)',
    }),
    variableArg({
      name: 'chapters',
      type: 'string[]',
      direction: 'out',
      description: 'tagged chapters stashed for the title translator',
    }),
  ],
  async invoke(env) {
    const chapters = env.items ?? [itemOf(env) as unknown as string]
    const flat = chapters.flat() as string[]
    const items = flat.map((md) => {
      const heading = /^#\s+.+$/m.exec(md)?.[0] ?? '# Untitled'
      return { text: heading, targetLang: 'ru', sourceLang: 'en' }
    })
    return setVariable({ ...withItem(env, items[0] as never), items }, 'chapters', flat)
  },
})

/** Heading text of `titleTranslator` output (it may wrap the heading in frontmatter). */
export function titleOf(text: string): string {
  const heading = [...text.matchAll(/^#\s+(.+)$/gm)].at(-1)?.[1]
  return (heading ?? text).trim()
}
