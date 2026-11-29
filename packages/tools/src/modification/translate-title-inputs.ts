import {
  category,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import { chapterNumberOf } from '../normalization/glossary-extractor.js'
import { titleOf } from '../normalization/translation-stage.js'
import type { PasteChapterTitleInput } from './paste-chapter-title.js'

/**
 * Maps a translated title batch plus the `chapters` variable onto
 * {@link PasteChapterTitleInput} envelopes (`{ chapterNum, titleRu }`), ready for
 * `createPasteChapterTitle`.
 *
 * The title translator emits one `{ text: '# <ru title>' }` per chapter in source order; the
 * chapter number comes from the EN markdown so a batch keeps the book numbering.
 */
export const titlesToPasteInputs = defineTool<{ text: string }, PasteChapterTitleInput>({
  name: 'titles-to-paste-inputs',
  version: '1.0.0',
  description: 'Maps the translated title batch onto paste-chapter-title inputs.',
  args: [
    itemArg({
      type: 'object',
      description: 'batch of `{ text }` translated titles, one per chapter, in source order',
    }),
    variableArg({
      name: 'chapters',
      type: 'array',
      description: 'EN chapter markdown, one per chapter; supplies the chapter numbers',
    }),
  ],
  annotations: [
    tool('TL285', {
      name: 'titles-to-paste-inputs',
      description: 'Maps a translated title batch onto chapter-number/title pairs.',
      refs: ['UC059'],
    }),
    category(['translator']),
  ],
  async invoke(env) {
    const chapters = getVariable<string[]>(env, 'chapters') ?? []
    const payload = itemOf(env)
    const outs = env.items ?? (Array.isArray(payload) ? payload : [payload])
    const items = chapters.map((markdown, index) => ({
      chapterNum: chapterNumberOf(markdown, index + 1),
      titleRu: titleOf((outs[index] as { text?: string } | undefined)?.text ?? ''),
    }))
    return { ...withItem(env, items[0] as PasteChapterTitleInput), items }
  },
})
