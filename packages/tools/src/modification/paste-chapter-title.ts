import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { annotate, category, defineTool, itemArg, itemOf, tool, withItem } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { FRONTMATTER, HEADING_LINE, TITLE_LINE } from '../constants.js'
import { type ChaptersDirOptions, resolveChaptersDir } from '../core/chapters-uri.js'
import { atomicWriteFile } from '../core/fs-write.js'

/**
 * Pastes a translated RU title into the matching `chapters/ru/chapter<N>.md`: the frontmatter
 * `title:` line (only when the file already carries a frontmatter block) and the first `# `
 * heading are rewritten surgically — every other byte is kept, so the EN/RU line parity of the
 * body is untouched. No-op when the ru file does not exist yet — the body stage writes it
 * later and takes the title from chapter meta (docs/plans/translation-slots-chunks.md §3).
 */

/** Input of the paste tool: the chapter number and its translated title. */
export interface PasteChapterTitleInput {
  chapterNum: number
  titleRu: string
}

export interface CreatePasteChapterTitleOptions extends ChaptersDirOptions {
  /** Book chapters directory; the ru chapter is `join(chaptersDir, 'ru', chapter<N>.md)`. */
  chaptersDir?: string
  /** Chapter directory URI/alias; used when `chaptersDir` is absent. Default `@chapters`. */
  chaptersUri?: string
  /** Log one line per pasted title. Default: true. */
  log?: boolean
}

/** Rewrites the title in `markdown`; returns the input unchanged when no heading exists. */
export function pasteTitleIntoChapter(markdown: string, titleRu: string): string {
  let out = markdown
  const frontmatter = FRONTMATTER.exec(out)?.[0]
  if (frontmatter !== undefined) {
    const patched = TITLE_LINE.test(frontmatter)
      ? frontmatter.replace(TITLE_LINE, `title: ${titleRu}`)
      : frontmatter.replace(/^---\n/, `---\ntitle: ${titleRu}\n`)
    out = patched + out.slice(frontmatter.length)
  }
  if (!HEADING_LINE.test(out)) return markdown
  return out.replace(HEADING_LINE, `# ${titleRu}`)
}

const pasteChapterTitleToolAnnotation = tool('TL284', {
  name: 'paste-chapter-title',
  description: 'Pastes a translated title into the ru chapter doc.',
  refs: [],
})

export function createPasteChapterTitle(options: CreatePasteChapterTitleOptions) {
  const pasteOne = async (
    input: PasteChapterTitleInput,
    chaptersDir: string,
    ctx: ToolContext,
  ): Promise<PasteChapterTitleInput> => {
    const path = join(chaptersDir, 'ru', `chapter${input.chapterNum}.md`)
    if (!existsSync(path)) {
      ctx.run.logger.info(
        `[translate] chapter=${input.chapterNum} title not pasted: ${path} does not exist yet`,
      )
      return input
    }
    const pasted = pasteTitleIntoChapter(await readFile(path, 'utf-8'), input.titleRu)
    await atomicWriteFile(path, pasted)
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
    args: [
      itemArg({
        type: 'object',
        description:
          '`{ chapterNum, titleRu }` (or a batch of them) naming the ru chapter and its title',
      }),
    ],
    annotations: [pasteChapterTitleToolAnnotation, category(['translator'])],
    async invoke(
      env: Exchange<PasteChapterTitleInput>,
      ctx: ToolContext,
    ): Promise<Exchange<PasteChapterTitleInput>> {
      const chaptersDir = resolveChaptersDir(ctx, options)
      const items = env.items
      if (items !== undefined && items.length > 0) {
        const pasted = await Promise.all(items.map((item) => pasteOne(item, chaptersDir, ctx)))
        return { ...withItem(env, pasted[0] as PasteChapterTitleInput), items: pasted }
      }
      return withItem(env, await pasteOne(itemOf(env), chaptersDir, ctx))
    },
  })
}

annotate(createPasteChapterTitle, pasteChapterTitleToolAnnotation)
