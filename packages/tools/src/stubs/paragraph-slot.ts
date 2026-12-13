import { category, defineTool, itemArg, itemOf, tool, withItem } from '@mt/core'
import type { ParagraphTranslatorState } from '../modification/paragraph-translator.js'

/**
 * Stub paragraph translation slot for dry runs.
 * Wraps each paragraph in mock markers instead of actual translation.
 * Used with `.with({ translate: stubParagraphTranslateSlot })` on `paragraphTranslator`.
 */
export const stubParagraphTranslateSlot = defineTool<
  ParagraphTranslatorState,
  ParagraphTranslatorState
>({
  name: 'stub-paragraph-translate-slot',
  version: '1.0.0',
  description: 'Dry-run paragraph translation slot that wraps output in mock markers',
  args: [
    itemArg({
      type: 'object',
      description: 'paragraph translator state; returns it with mock-marked translated paragraphs',
    }),
  ],
  annotations: [
    tool('TL236', {
      name: 'stub-paragraph-translate-slot',
      description: 'Dry-run paragraph translation slot with mock markers.',
      refs: [],
    }),
    category(['stub']),
  ],
  invoke: async (env, _ctx) =>
    withItem(env, {
      ...itemOf(env),
      translated: itemOf(env).paragraphs.map((p: string) => `[mock]${p}[/mock]`),
    }),
})
