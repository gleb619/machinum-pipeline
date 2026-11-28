import { readFile, stat } from 'node:fs/promises'
import { basename, sep } from 'node:path'
import type { ExchangeInput, ParsedUri, Source, SourceContext } from '@mt/core'
import {
  DEFAULT_CHUNK_SEPARATOR,
  category,
  chapterHeadingNumber,
  chapterSelection,
  parseChunks,
  useCase,
} from '@mt/core'
import { chapterNumFromFileName } from './chapter-files.js'
import type { WalkedFile } from './file-walk.js'
import { walkFiles } from './file-walk.js'
import { registerWaypointPair } from './registration.js'
import { resumeFrom } from './resume.js'
import { resolveUriInContext } from './settings.js'

/**
 * Chapter Input Source — `chapter://<dir|file.md>`, one envelope per chapter, `meta.chapterNum`
 * stamped.
 *
 * The reader counterpart of the WT004 target. `md://` is type-blind (one envelope per `.md` file),
 * so a book directory that also holds non-unit documents forced every consumer to re-filter it;
 * this source decides what is a chapter once, at the entry point.
 *
 * Recognition order for the corpus of `.md` files under the root:
 *   1. the normalized layout the target writes (`chapter7.md`) — lang from the subdirectory;
 *   2. the authored layout (`chapter-1.en.md`) — lang from the inline code, else the subdirectory;
 *   3. only when no file name in the corpus carries a number, the `# Chapter N` / `# Глава N`
 *      heading in the file body.
 * A file matching none is not a chapter and never reaches the stream (`index.md`, `plot.md`).
 *
 * Selection: `?only=1,3`, defaulting to `MT_ONLY_CHAPTERS`; the URI wins over the environment.
 * The root may be a single `.md` file (the one-file corpus). A missing root yields nothing.
 *
 * `?split=chunks` fans each chapter out into its fixated parts: a leading YAML frontmatter
 * block is dropped, the body is parsed on `---` separator lines with the core `parseChunks`
 * helper, and every part becomes one envelope with `meta.partIndex` / `meta.partCount`.
 * A chapter without separators yields exactly one part (`partIndex: 0`, `partCount: 1`).
 *
 * Template: <dir>/<lang>/chapter<num>.md
 */

/** Authored chapter names: `chapter-1.md`, `chapter_1_en.md`, `chapter 1.en.md`. */
const AUTHORED_CHAPTER_RE = /^chapter[-_ ]?(\d+)(?:[._-]([a-z]{2,3}))?\.md$/i

/** Values accepted by `chapter://...?split=<value>`. */
export const CHAPTER_SPLIT_VALUES = ['chunks'] as const
export type ChapterSplitValue = (typeof CHAPTER_SPLIT_VALUES)[number]

/**
 * A YAML frontmatter block is `---` … `---` at the very start of the file. The closing
 * delimiter must be its own line, so body separators after it stay intact — a body that
 * merely starts with a separator line but has no closing block is left untouched.
 */
const FRONTMATTER_RE = /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

/** A discovered chapter; `text` is set only when recognition had to read the file. */
interface ChapterDoc {
  path: string
  chapterNum: number
  lang: string | undefined
  text: string | undefined
}

/** Language folder: the deepest subdirectory name (`''` at the root has no lang). */
function langOfDir(relativeDir: string): string | undefined {
  return relativeDir === '' ? undefined : relativeDir.split(sep).at(-1)
}

/**
 * `?only=` as a chapter list. `x` is not a number at all and throws; a number that is not a
 * positive integer (`0`, `1.5`) is dropped, as `MT_ONLY_CHAPTERS` drops it. Empty = no narrowing.
 */
function parseOnly(value: string | undefined, raw: string): Set<number> | undefined {
  if (value === undefined) return undefined
  const nums: number[] = []
  for (const entry of value.split(',')) {
    const text = entry.trim()
    if (text === '') continue
    const parsed = Number(text)
    if (Number.isNaN(parsed)) {
      throw new Error(
        `chapter source '${raw}': ?only must be a comma-separated list of chapter numbers, got '${value}'`,
      )
    }
    if (Number.isInteger(parsed) && parsed > 0) nums.push(parsed)
  }
  return nums.length > 0 ? new Set(nums) : undefined
}

/** Validate `?split=` at factory time; `undefined` means one envelope per chapter. */
function parseSplitValue(uri: ParsedUri): ChapterSplitValue | undefined {
  const value = uri.query.split
  if (value === undefined) return undefined
  if (!(CHAPTER_SPLIT_VALUES as readonly string[]).includes(value)) {
    throw new Error(
      `chapter source '${uri.raw}': unknown ?split value '${value}' ` +
        `(allowed: ${CHAPTER_SPLIT_VALUES.join(', ')})`,
    )
  }
  return value as ChapterSplitValue
}

/** Drop a leading YAML frontmatter block; the body keeps every `---` line after it. */
function stripLeadingFrontmatter(text: string): string {
  const match = FRONTMATTER_RE.exec(text)
  return match === null ? text : text.slice(match[0].length)
}

/**
 * Fixated parts of one chapter. `parseChunks` trims and drops empty parts, so text without
 * separator lines parses to a single part; an empty body is normalised to one empty part so
 * consumers always see `partIndex: 0` / `partCount: 1`.
 */
function chapterParts(text: string): string[] {
  const parts = parseChunks(stripLeadingFrontmatter(text), DEFAULT_CHUNK_SEPARATOR)
  return parts.length > 0 ? parts : ['']
}

/** Chapters under `baseDir` in the source's deterministic order (`lang` -> number -> path). */
async function discoverChapters(
  baseDir: string,
  only: Set<number> | undefined,
): Promise<ChapterDoc[]> {
  const files = await markdownFiles(baseDir)

  // Names are authoritative for a corpus whose files are named with numbers, so the heading
  // fallback only runs when no name matched at all. Deciding per file instead admits derived
  // artefacts: `schema/chapter1.summary.md` opens with the parent chapter's verbatim
  // `# Chapter 1: The Donation` heading and would enter the stream as a second chapter 1, which
  // then collides in an `md://` dir-mode target. The corpus decision ignores `only` — narrowing
  // the selection to nothing must not silently switch the corpus to the heading rule.
  const named = numberedByName(files)
  const docs =
    named.length > 0
      ? named.filter((doc) => only?.has(doc.chapterNum) ?? true)
      : await numberedByHeading(files, only)

  docs.sort((a, b) => {
    const langCmp = (a.lang ?? '').localeCompare(b.lang ?? '')
    if (langCmp !== 0) return langCmp
    if (a.chapterNum !== b.chapterNum) return a.chapterNum - b.chapterNum
    return a.path.localeCompare(b.path)
  })
  return docs
}

/** Files whose name carries the chapter number; `text` stays unset, nothing is read. */
function numberedByName(files: WalkedFile[]): ChapterDoc[] {
  const docs: ChapterDoc[] = []
  for (const file of files) {
    const named = chapterFromName(file.name, langOfDir(file.relativeDir))
    if (named === undefined) continue
    docs.push({ path: file.path, chapterNum: named.chapterNum, lang: named.lang, text: undefined })
  }
  return docs
}

/** Chapters numbered from the body heading; only for a corpus whose names carry no numbers. */
async function numberedByHeading(
  files: WalkedFile[],
  only: Set<number> | undefined,
): Promise<ChapterDoc[]> {
  const docs: ChapterDoc[] = []
  for (const file of files) {
    // Only a body heading can number this file, so it has to be read.
    const text = await readFile(file.path, 'utf-8')
    const chapterNum = chapterHeadingNumber(text)
    if (chapterNum === undefined || (only !== undefined && !only.has(chapterNum))) continue
    docs.push({ path: file.path, chapterNum, lang: langOfDir(file.relativeDir), text })
  }
  return docs
}

/** Chapter number and language encoded in a file name; `undefined` when the name says neither. */
function chapterFromName(
  name: string,
  dirLang: string | undefined,
): { chapterNum: number; lang: string | undefined } | undefined {
  const byName = chapterNumFromFileName(name)
  if (byName !== undefined) return { chapterNum: byName, lang: dirLang }
  const authored = AUTHORED_CHAPTER_RE.exec(name)
  if (authored?.[1] === undefined) return undefined
  return {
    chapterNum: Number.parseInt(authored[1], 10),
    lang: authored[2] ?? dirLang,
  }
}

/** The corpus: a `.md` file root is a one-file corpus, anything else is walked recursively. */
async function markdownFiles(root: string): Promise<WalkedFile[]> {
  const single = await markdownFileRoot(root)
  if (single !== undefined) return [single]
  return walkFiles(
    root,
    (entry) => {
      if (entry.isDirectory) return 'recurse'
      return entry.name.toLowerCase().endsWith('.md') ? 'collect' : 'skip'
    },
    { onMissingDir: 'ignore' },
  )
}

/** The root itself when it is a `.md` file, so `chapter://<file.md>` matches `md://` on a file. */
async function markdownFileRoot(root: string): Promise<WalkedFile | undefined> {
  // A missing root is the source's "emit nothing" case; anything else is a real read error.
  const info = await stat(root).catch((error: unknown) => {
    if (isNotFound(error)) return undefined
    throw error
  })
  if (info === undefined || !info.isFile()) return undefined
  const name = basename(root)
  if (!name.toLowerCase().endsWith('.md')) return undefined
  return { path: root, name, relativeDir: '' }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  )
}

async function* readChapterEnvelopes<T>(
  baseDir: string,
  only: Set<number> | undefined,
  split: ChapterSplitValue | undefined,
): AsyncIterable<ExchangeInput<T>> {
  for (const doc of await discoverChapters(baseDir, only)) {
    const text = doc.text ?? (await readFile(doc.path, 'utf-8'))
    const meta: Record<string, unknown> = { chapterNum: doc.chapterNum, filePath: doc.path }
    if (doc.lang !== undefined) meta.lang = doc.lang
    if (split === undefined) {
      yield { id: `chapter:${doc.path}`, item: text as T, meta }
      continue
    }
    const parts = chapterParts(text)
    for (const [index, part] of parts.entries()) {
      yield {
        id: `chapter:${doc.path}#part${index}`,
        item: part as T,
        meta: { ...meta, partIndex: index, partCount: parts.length },
      }
    }
  }
}

export function createChapterInputSource<T>(uri: ParsedUri): Source<T> {
  const only = parseOnly(uri.query.only, uri.raw)
  const split = parseSplitValue(uri)
  return {
    uri: uri.raw,
    lifestyle: 'resumable',
    async *start(ctx: SourceContext): AsyncIterable<ExchangeInput<T>> {
      const baseDir = resolveUriInContext(uri, 'chapter', ctx)
      yield* readChapterEnvelopes<T>(baseDir, only ?? chapterSelection(ctx.run.global.env), split)
    },
    async *resume(ctx: SourceContext, cursor: unknown): AsyncIterable<ExchangeInput<T>> {
      const baseDir = resolveUriInContext(uri, 'chapter', ctx)
      const selection = only ?? chapterSelection(ctx.run.global.env)
      yield* resumeFrom(() => readChapterEnvelopes<T>(baseDir, selection, split), cursor)
    },
  }
}

registerWaypointPair({
  id: 'WT018',
  source: {
    factory: createChapterInputSource,
    name: 'chapter-input source',
    description:
      'Reads a chapter corpus (directory or single `.md` file): numbered chapter files (normalized or authored naming) decide the corpus, with a heading fallback only when no name carries a number; non-chapter documents are skipped; `?split=chunks` fans each chapter out into its fixated `---` parts.',
    schemes: ['chapter'],
    useCase: useCase('UC082'),
    category: category(['storage']),
  },
})
