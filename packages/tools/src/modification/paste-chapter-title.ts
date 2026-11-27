import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Chapter, category, defineTool, tool, withItem } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { atomicWriteFile } from '../core/fs-write.js'
import { readChapterDoc, writeChapterDoc } from './chapter-doc.js'

/**
 * Pastes a translated RU title into the matching `chapters/ru/chapter<N>.md`: frontmatter
 * `title:` and the `# ` heading are rewritten, the body is untouched. No-op when the ru file
 * does not exist yet — the body stage writes it later and takes the title from chapter meta
 * (docs/plans/translation-slots-chunks.md §3).
 */

/** Input of the paste tool: the chapter number and its translated title. */
export interface PasteChapterTitleInput {
  chapterNum: number
  titleRu: string
}

export interface CreatePasteChapterTitleOptions {
  /** Book chapters directory; the ru chapter is `join(chaptersDir, 'ru', chapter<N>.md)`. */
  chaptersDir: string
  /** Log one line per pasted title. Default: true. */
  log?: boolean
}

const DOC_CHAPTER_ID = 'chapter-doc'
const DOC_BOOK_ID = 'chapter-doc'

export function createPasteChapterTitle(options: CreatePasteChapterTitleOptions) {
  const pasteOne = async (
    input: PasteChapterTitleInput,
    ctx: ToolContext,
  ): Promise<PasteChapterTitleInput> => {
    const path = join(options.chaptersDir, 'ru', `chapter${input.chapterNum}.md`)
    if (!existsSync(path)) {
      ctx.run.logger.info(
        `[translate] chapter=${input.chapterNum} title not pasted: ${path} does not exist yet`,
      )
      return input
    }
    const doc = readChapterDoc(await readFile(path, 'utf-8'))
    doc.meta = { ...doc.meta, title: input.titleRu }
    doc.chapter = new Chapter({
      id: DOC_CHAPTER_ID,
      meta: { bookId: DOC_BOOK_ID },
      text: `# ${input.titleRu}\n\n${doc.chapter.content}`,
    })
    await atomicWriteFile(path, await writeChapterDoc(doc))
    if (options.log !== false) {
      ctx.run.logger.info(`[translate] chapter=${input.chapterNum} title pasted`)
    }
    return input
  }

  return defineTool<PasteChapterTitleInput, PasteChapterTitleInput>({
    name: 'paste-chapter-title',
    version: '1.0.0',
    description:
      'Pastes the translated RU title into chapters/ru/chapter<N>.md (frontmatter title + H1); no-op when the file is absent.',
    annotations: [
      tool('TL284', {
        name: 'paste-chapter-title',
        description: 'Pastes a translated title into the ru chapter doc.',
        refs: [],
      }),
      category(['translator']),
    ],
    async invoke(
      env: Exchange<PasteChapterTitleInput>,
      ctx: ToolContext,
    ): Promise<Exchange<PasteChapterTitleInput>> {
      const items = env.items
      if (items !== undefined && items.length > 0) {
        const pasted = await Promise.all(items.map((item) => pasteOne(item, ctx)))
        return { ...withItem(env, pasted[0] as PasteChapterTitleInput), items: pasted }
      }
      return withItem(env, await pasteOne(env.item, ctx))
    },
  })
}
