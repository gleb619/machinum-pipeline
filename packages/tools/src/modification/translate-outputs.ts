import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool, getVariable, withItem } from '@mt/core'
import { appendMdOutput } from '../core/md-outputs.js'
import type { LineParityInput } from '../verification/line-parity-linter.js'

export interface TranslateOutputsOptions {
  /** Directory holding the existing `titles.json` (merged, never overwritten wholesale). */
  chaptersDir: string
  /** Subfolder of the RU chapters. Default: `ru`. */
  ruDir?: string
  /** Titles file name (target root). Default: `titles.json`. */
  titlesFile?: string
  /**
   * Merge the translated titles into `titlesFile`. Default: `true`. The chunks:// flow passes
   * `false`: titles live in the ru chapter docs (pasted by `createPasteChapterTitle`), no
   * `titles.json` is written (docs/plans/translation-slots-chunks.md).
   */
  titles?: boolean
  /** Log a one-line message. Default: true. */
  log?: boolean
}

/** Existing titles file (`{ "<n>": { en, ru } }`); empty when absent or malformed. */
function readTitles(path: string): Record<string, { en: string; ru: string }> {
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as Record<string, { en: string; ru: string }>
  } catch {
    return {}
  }
}

/**
 * Write intents for translated `{ en, ru }` pairs: `<ruDir>/chapter<N>.md` per chapter and,
 * unless `titles: false`, the merged `<titlesFile>`. Needs variables `chapterNums` and
 * `titlesRu` (from `createChapterBodyTranslator`). Item becomes `''`.
 *
 * Parts of one chapter (the chunks:// flow emits one pair per part, in `partIndex` order)
 * are assembled back into a single chapter file: pairs are grouped by `chapterNums[i]` in
 * arrival order and joined losslessly (the part splitter slices the source, so `join('')`
 * restores the chapter's line structure).
 */
export function createTranslateOutputs(options: TranslateOutputsOptions) {
  const ruDir = options.ruDir ?? 'ru'
  const titlesFile = options.titlesFile ?? 'titles.json'
  const writeTitles = options.titles !== false
  return defineTool<LineParityInput, string>({
    name: 'translate-outputs',
    version: '1.1.0',
    description: `Emits ${ruDir}/chapter<N>.md${writeTitles ? ` and ${titlesFile}` : ''} (parts of one chapter assembled in order).`,
    async invoke(env, ctx) {
      const pairs = env.items ?? [env.item]
      const nums = getVariable<number[]>(env, 'chapterNums') ?? []
      const titlesRu = getVariable<string[]>(env, 'titlesRu') ?? []
      const titles = writeTitles ? readTitles(join(options.chaptersDir, titlesFile)) : {}
      const chapters = new Map<number, { en: string[]; ru: string[] }>()
      pairs.forEach((pair, i) => {
        const n = nums[i] ?? 0
        const entry = chapters.get(n) ?? { en: [], ru: [] }
        entry.en.push(pair.en)
        entry.ru.push(pair.ru)
        chapters.set(n, entry)
        if (writeTitles) {
          // Only the part carrying the heading contributes the title pair; later parts of the
          // same chapter keep it (their `titlesRu` entry is body text, not a title).
          const en = /^#\s+(.+)$/m.exec(pair.en)?.[1]?.trim()
          const prev = titles[String(n)]
          titles[String(n)] = {
            en: en ?? prev?.en ?? '',
            ru: en !== undefined ? (titlesRu[i] ?? '') : (prev?.ru ?? ''),
          }
        }
      })
      let out = withItem(env, '')
      for (const [n, entry] of chapters) {
        out = appendMdOutput(out, {
          name: ruDir,
          subdir: ruDir,
          filename: `chapter${n}.md`,
          content: entry.ru.join(''),
        })
      }
      if (writeTitles) {
        out = appendMdOutput(out, {
          name: 'titles',
          subdir: '',
          filename: titlesFile,
          content: `${JSON.stringify(titles, null, 2)}\n`,
        })
      }
      if (options.log !== false) {
        ctx.run.logger.info(
          `[translate] wrote ${chapters.size} chapter(s) [${[...chapters.keys()].join(', ')}]`,
        )
      }
      return out
    },
  })
}
