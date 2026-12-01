/**
 * Chapter pairing and text normalization for the standalone parity linter.
 *
 * The linter must accept every EN side of the book: the fixated chapters
 * (`chapters/prepared/chapter<N>.md`), the canonical ones (`chapters/normalized/chapter<N>.md`)
 * and the book itself (`books/book2/chapter-<N>.en.md`). Those carry the same text in two file
 * name layouts, so chapters are paired by number, never by file name, and both sides are
 * normalized to the text the translator actually worked on.
 */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseChunks } from '@mt/core'

/** `chapter42.md`, `chapter-42.md`, `chapter-42.en.md` — a chapter file with an optional language tag. */
const CHAPTER_FILE_RE = /^chapter[-_ ]?(\d+)(?:[._-]([a-z]{2,3}))?\.md$/i

/** The normalized layout the chapter target writes. */
const CANONICAL_FILE_RE = /^chapter\d+\.md$/i

/** A YAML frontmatter block at the very start of a document. */
const FRONTMATTER_RE = /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

/** The chunk separator the fixation step writes between the parts of a chapter. */
const CHUNK_SEPARATOR = '---'

/**
 * The chapter number encoded in a file name; `undefined` when the name carries none.
 *
 * Files without a chapter number (`index.md`, `plot.md`, summaries) are not chapters.
 */
export function chapterNumberOfFile(name: string): number | undefined {
  const digits = CHAPTER_FILE_RE.exec(name)?.[1]
  if (digits === undefined) return undefined
  const value = Number.parseInt(digits, 10)
  return Number.isFinite(value) ? value : undefined
}

/**
 * The chapter files of a directory, keyed by chapter number.
 *
 * The first file wins when a number appears twice, except the normalized layout
 * (`chapter<N>.md`) which beats the authored one (`chapter-<N>.en.md`).
 */
export async function chapterFiles(dir: string): Promise<Map<number, string>> {
  const names = (await readdir(dir)).filter((name) => name.endsWith('.md')).sort()
  const files = new Map<number, string>()
  for (const name of names) {
    const number = chapterNumberOfFile(name)
    if (number === undefined) continue
    const current = files.get(number)
    if (current === undefined || rank(name) < rank(current)) files.set(number, join(dir, name))
  }
  return files
}

/** Layout preference: the normalized name wins over the authored one. */
function rank(name: string): number {
  return CANONICAL_FILE_RE.test(name) ? 0 : 1
}

/**
 * The source text the translator worked on: the frontmatter dropped, the chunk separator lines
 * removed and the edges trimmed.
 *
 * The fixated chapters carry `---` separator lines between the parts; the translation assembled
 * from those parts does not. Dropping them makes source and translation share one line structure,
 * whatever EN side the linter is pointed at.
 */
export function sourceText(raw: string): string {
  const body = raw.replace(FRONTMATTER_RE, '')
  return parseChunks(body, CHUNK_SEPARATOR).join('\n\n').trim()
}

/**
 * The translated text, trimmed: the chapter target writes no trailing newline.
 *
 * The RU text is never split on `---`: a translated line may legitimately be a scene break.
 */
export function targetText(raw: string): string {
  return raw.trim()
}
