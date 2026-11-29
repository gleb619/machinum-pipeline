import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  defineStage,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  variableArg,
  withItem,
  wrap,
} from '@mt/core'
import type { Exchange, ReportedTerm, ToolContext } from '@mt/core'
import { type ChaptersDirOptions, resolveChaptersDir } from '../core/chapters-uri.js'
import { VAR_MD_OUTPUTS, appendMdOutput } from '../core/md-outputs.js'
import { dedupeReportedTerms } from '../normalization/translation-prompt.js'
import type { LineParityInput } from '../verification/line-parity-linter.js'
import { termsFrontmatter } from './chapter-doc-frontmatter.js'

export interface TranslateOutputsOptions extends ChaptersDirOptions {
  /** Directory holding the existing `titles.json` (merged, never overwritten wholesale). */
  chaptersDir?: string
  /** Chapter directory URI/alias; used when `chaptersDir` is absent. Default `@chapters`. */
  chaptersUri?: string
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
  /**
   * Separator inserted between the translated parts of one chapter. Default `''` keeps the
   * lossless (byte-sliced) parts of earlier callers; the fixated `---` chunk flow passes
   * `'\n\n'` because `parseChunks` trims each part before translating it.
   */
  partSeparator?: string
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
 * Resolved output layout of one tool instance, threaded through the chain input. `dir` keeps
 * the raw `ChaptersDirOptions` — the chapter directory resolves at invoke time (stage `collect`),
 * not at construction.
 */
type TranslateLayout = {
  dir: ChaptersDirOptions
  ruDir: string
  titlesFile: string
  writeTitles: boolean
  partSeparator: string
  log: boolean
}

/** Chain input: the envelope plus the layout of the instance that received it. */
type TranslateRun = { env: Exchange<LineParityInput>; layout: TranslateLayout }

/** Stage payload after `collect`: the batch pairs and the variables and files they merge into. */
type TranslateSources = TranslateRun & {
  chaptersDir: string
  pairs: LineParityInput[]
  nums: number[]
  titlesRu: string[]
  titles: Record<string, { en: string; ru: string }>
}

/** After `group`: chapter parts assembled back into one entry per chapter number. */
type TranslateGrouped = TranslateSources & {
  chapters: Map<number, { en: string[]; ru: string[]; terms: ReportedTerm[] }>
}

/** After an intent stage: the envelope carrying the `mdOutputs` appended so far. */
type TranslateIntents = TranslateGrouped & { out: Exchange<string> }

/** Stage: the resolved chapter directory, the batch inputs, the variables and the titles file. */
const translateCollectStage = defineStage(
  'collect',
  (run: TranslateRun, ctx: ToolContext): TranslateSources => {
    const { env, layout } = run
    const chaptersDir = resolveChaptersDir(ctx, layout.dir)
    const emptyTitles: Record<string, { en: string; ru: string }> = {}
    return {
      ...run,
      chaptersDir,
      pairs: env.items ?? [itemOf(env)],
      nums: getVariable<number[]>(env, 'chapterNums') ?? [],
      titlesRu: getVariable<string[]>(env, 'titlesRu') ?? [],
      titles: layout.writeTitles ? readTitles(join(chaptersDir, layout.titlesFile)) : emptyTitles,
    }
  },
)

/** Stage: group the parts per chapter and merge the title pairs. */
const translateGroupStage = defineStage('group', (s: TranslateSources): TranslateGrouped => {
  const chapters = new Map<number, { en: string[]; ru: string[]; terms: ReportedTerm[] }>()
  s.pairs.forEach((pair, i) => {
    const n = s.nums[i] ?? 0
    const entry = chapters.get(n) ?? { en: [], ru: [], terms: [] }
    entry.en.push(pair.en)
    entry.ru.push(pair.ru)
    entry.terms.push(...(pair.terms ?? []))
    chapters.set(n, entry)
    if (s.layout.writeTitles) {
      // Only the part carrying the heading contributes the title pair; later parts of the
      // same chapter keep it (their `titlesRu` entry is body text, not a title).
      const en = /^#\s+(.+)$/m.exec(pair.en)?.[1]?.trim()
      const prev = s.titles[String(n)]
      s.titles[String(n)] = {
        en: en ?? prev?.en ?? '',
        ru: en !== undefined ? (s.titlesRu[i] ?? '') : (prev?.ru ?? ''),
      }
    }
  })
  return { ...s, chapters }
})

/** Stage: one `md://` intent per assembled chapter (parts joined with `partSeparator`). */
const translateChapterIntentsStage = defineStage('chapters', (s: TranslateGrouped) => {
  let out = withItem(s.env, '')
  for (const [n, entry] of s.chapters) {
    // The `<terms>` report of the chapter's replies travels into the doc as frontmatter, where
    // readChapterDoc puts it back on the chapter (`body().terms()`). No report, no block.
    const frontmatter = termsFrontmatter(dedupeReportedTerms(entry.terms))
    const body = entry.ru.join(s.layout.partSeparator)
    out = appendMdOutput(out, {
      name: s.layout.ruDir,
      subdir: s.layout.ruDir,
      filename: `chapter${n}.md`,
      content: frontmatter === '' ? body : `${frontmatter}\n\n${body}`,
    })
  }
  return { ...s, out }
})

/** Stage: the merged titles file (skipped when the instance has `titles: false`). */
const translateTitlesIntentStage = defineStage('titles', (s: TranslateIntents) => {
  if (!s.layout.writeTitles) return s
  return {
    ...s,
    out: appendMdOutput(s.out, {
      name: 'titles',
      subdir: '',
      filename: s.layout.titlesFile,
      content: `${JSON.stringify(s.titles, null, 2)}\n`,
    }),
  }
})

/** Stage: the one-line summary, then the finished envelope. */
const translateReportStage = defineStage('report', (s: TranslateIntents, ctx: ToolContext) => {
  if (s.layout.log) {
    ctx.run.logger.info(
      `[translate] wrote ${s.chapters.size} chapter(s) [${[...s.chapters.keys()].join(', ')}]`,
    )
  }
  return s.out
})

/** The `translate-outputs` chain, exported for `intercept(...)`. */
export const translateOutputsChain = wrap<TranslateRun, Exchange<string>, ToolContext>(
  'translate-outputs',
  translateCollectStage,
  translateGroupStage,
  translateChapterIntentsStage,
  translateTitlesIntentStage,
  translateReportStage,
)

/**
 * Write intents for translated `{ en, ru }` pairs: `<ruDir>/chapter<N>.md` per chapter and,
 * unless `titles: false`, the merged `<titlesFile>`. Needs variables `chapterNums` and
 * `titlesRu` (from `createChapterBodyTranslator`). Item becomes `''`.
 *
 * Parts of one chapter (the chunk flow emits one pair per part, in `partIndex` order) are
 * assembled back into a single chapter file: pairs are grouped by `chapterNums[i]` in arrival
 * order and joined with `partSeparator` (default `''`, which restores a lossless byte slice;
 * the fixated `---` flow passes `'\n\n'` because its chunks are trimmed).
 *
 * The invoke is the {@link translateOutputsChain} stage chain (`collect` → `group` →
 * `chapters` → `titles` → `report`), so the chapter-directory resolution, the titles-file read
 * and each artifact group can be intercepted separately.
 *
 * A pair carrying the `<terms>` report of its replies adds a `terms:` frontmatter block to the
 * chapter file — the only place the report survives, since it is metadata and never part of the
 * translated text. Chapters without a report are written byte-for-byte as before.
 */
export function createTranslateOutputs(options: TranslateOutputsOptions) {
  const layout: TranslateLayout = {
    dir: options,
    ruDir: options.ruDir ?? 'ru',
    titlesFile: options.titlesFile ?? 'titles.json',
    writeTitles: options.titles !== false,
    partSeparator: options.partSeparator ?? '',
    log: options.log !== false,
  }
  const { ruDir, titlesFile, writeTitles } = layout
  return defineTool<LineParityInput, string>({
    name: 'translate-outputs',
    version: '1.1.0',
    description: `Emits ${ruDir}/chapter<N>.md${writeTitles ? ` and ${titlesFile}` : ''} (parts of one chapter assembled in order).`,
    args: [
      itemArg({
        type: 'object',
        description:
          '`{ en, ru, terms? }` translated pair; a batch (`items`) is one pair per chapter part',
      }),
      variableArg({
        name: 'chapterNums',
        type: 'array',
        description: 'chapter number of each pair, in pair order',
      }),
      variableArg({
        name: 'titlesRu',
        type: 'array',
        description: 'RU title of each pair, in pair order',
      }),
      variableArg({
        name: VAR_MD_OUTPUTS,
        type: 'array',
        direction: 'out',
        description: `\`${ruDir}/chapter<N>.md\`${writeTitles ? ` and ${titlesFile}` : ''} md:// write intents`,
      }),
    ],
    invoke: (env, ctx) => translateOutputsChain({ env, layout }, ctx),
  })
}
