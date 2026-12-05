import { category, defineTool, itemArg, itemOf, tool, withItem } from '@mt/core'
import type { TitleTranslatorState } from '../modification/chapter-translator.js'

/**
 * Stub title translation slot for dry runs.
 * Wraps translated title in mock markers instead of actual translation.
 * Used with `.with({ translate: stubTitleTranslateSlot })` on `titleTranslator`.
 */
export const stubTitleTranslateSlot = defineTool<TitleTranslatorState, TitleTranslatorState>({
  name: 'stub-title-translate-slot',
  version: '1.0.0',
  description: 'Dry-run title translation slot that wraps output in mock markers',
  args: [
    itemArg({
      type: 'object',
      description: 'title translator state; returns it with a mock-marked translated title',
    }),
  ],
  annotations: [
    tool('TL238', {
      name: 'stub-title-translate-slot',
      description: 'Dry-run title translation slot with mock markers.',
      refs: [],
    }),
    category(['stub']),
  ],
  invoke: async (env, _ctx) =>
    withItem(
      env,
      itemOf(env).title
        ? { ...itemOf(env), translatedTitle: `[mock]${itemOf(env).title}[/mock]` }
        : itemOf(env),
    ),
})
