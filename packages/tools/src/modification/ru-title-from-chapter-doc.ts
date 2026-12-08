import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { annotate, category, defineTool, itemArg, metaArg, tool } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { type ChaptersDirOptions, resolveChaptersDir } from '../core/chapters-uri.js'
import { readChapterDoc } from './chapter-doc.js'

export interface RuTitleFromChapterDocOptions extends ChaptersDirOptions {
  /** Book chapters directory; the ru chapter is `join(chaptersDir, 'ru', chapter<N>.md)`. */
  chaptersDir?: string
  /** Chapter directory URI/alias; used when `chaptersDir` is absent. Default `@chapters`. */
  chaptersUri?: string
}

const ruTitleFromChapterDocToolAnnotation = tool('TL286', {
  name: 'ru-title-from-chapter-doc',
  description: 'Reads the RU title from an existing ru chapter doc into meta.titleRu.',
  refs: ['UC060'],
})

/**
 * Reads the RU title of an already written `chapters/ru/chapter<N>.md` (frontmatter `title`,
 * else the H1) into `meta.titleRu`, so a rerun keeps the pasted title while the body is
 * rewritten. First run: no ru file yet, so the envelope passes through and the body stage
 * falls back to the EN heading until the titles pipe pastes the RU title.
 */
export function createRuTitleFromChapterDoc(options: RuTitleFromChapterDocOptions = {}) {
  return defineTool<unknown, unknown>({
    name: 'ru-title-from-chapter-doc',
    version: '1.0.0',
    description: 'Sets meta.titleRu from the existing ru chapter doc (frontmatter title, else H1).',
    args: [
      itemArg({
        required: false,
        description: 'input is passed through; the title is read from the ru chapter file',
      }),
      metaArg({
        name: 'chapterNum',
        type: 'number',
        description: 'chapter number selecting `chapters/ru/chapter<N>.md`',
      }),
      metaArg({
        name: 'titleRu',
        type: 'string',
        description: 'written: RU title read from the existing ru chapter doc',
      }),
    ],
    annotations: [ruTitleFromChapterDocToolAnnotation, category(['translator'])],
    async invoke(env, ctx: ToolContext) {
      const chapterNum = Number(env.meta.chapterNum ?? 0)
      if (chapterNum < 1) return env
      const chaptersDir = resolveChaptersDir(ctx, options)
      const path = join(chaptersDir, 'ru', `chapter${chapterNum}.md`)
      if (!existsSync(path)) return env
      const doc = readChapterDoc(await readFile(path, 'utf-8'))
      const metaTitle = doc.meta?.title
      const titleRu =
        typeof metaTitle === 'string' && metaTitle.trim() !== ''
          ? metaTitle.trim()
          : doc.chapter.title
      if (titleRu === '') return env
      ctx.run.logger.info(`[translate] chapter=${chapterNum} title from ru doc`)
      return { ...env, meta: { ...env.meta, titleRu } }
    },
  })
}

annotate(createRuTitleFromChapterDoc, ruTitleFromChapterDocToolAnnotation)
