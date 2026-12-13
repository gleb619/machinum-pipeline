import { sep } from 'node:path'
import { CHAPTER_HEADING_RE, CHAPTER_NUMBER_RE, CHAPTER_RANGE_RE } from './constants.js'

/**
 * The chapter contract shared by the `chapter://` source and the `@mt/tools` stages.
 * It lives in core because `@mt/waypoint` may not import `@mt/tools`.
 */

/** One chapter heading: `# Chapter N` or `# Глава N`. */

/** Chapter number from a `# Chapter N` / `# Глава N` heading; `undefined` when the document has none. */
export function chapterHeadingNumber(markdown: string): number | undefined {
  const digits = CHAPTER_HEADING_RE.exec(markdown)?.[1]
  if (digits === undefined) return undefined
  const value = Number.parseInt(digits, 10)
  return Number.isFinite(value) ? value : undefined
}

/** Chapter number and inline language from a chapter file name; `undefined` when the name carries none. */
export function chapterFileMatch(name: string): { num: number; lang?: string } | undefined {
  const matched = /^chapter[-_ ]?(\d+)(?:[._-]([a-z]{2,3}))?\.md$/i.exec(name)
  const digits = matched?.[1]
  if (digits === undefined) return undefined
  const num = Number.parseInt(digits, 10)
  if (!Number.isFinite(num)) return undefined
  const lang = matched?.[2]
  return lang === undefined ? { num } : { num, lang }
}

/** Language folder: the deepest path segment; `undefined` for the root directory. */
export function chapterLanguageFromDir(relativeDir: string): string | undefined {
  return relativeDir === '' ? undefined : relativeDir.split(sep).at(-1)
}

/** Options of {@link parseChapterSelection}. */
export interface ChapterSelectionOptions {
  /** Throw on a malformed entry instead of dropping it. */
  strict?: boolean
}

/**
 * Parse a chapter selection. Accepts a comma list of positive integers and inclusive ranges
 * (`1,3`, `1-3`, `1-3,5`). Duplicates collapse and the result is sorted.
 * `strict` throws on a malformed entry; otherwise invalid entries are dropped.
 * `undefined` means no narrowing.
 */
export function parseChapterSelection(
  raw: string,
  options: ChapterSelectionOptions = {},
): Set<number> | undefined {
  const numbers = new Set<number>()
  const fail = (entry: string): void => {
    if (options.strict === true) {
      throw new Error(`invalid chapter selection entry '${entry}' in '${raw}'`)
    }
  }
  for (const entry of raw.split(',')) {
    const text = entry.trim()
    if (text === '') continue
    const range = CHAPTER_RANGE_RE.exec(text)
    if (range !== null) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
        fail(entry)
        continue
      }
      for (let chapter = start; chapter <= end; chapter++) numbers.add(chapter)
      continue
    }
    if (!CHAPTER_NUMBER_RE.test(text)) {
      fail(entry)
      continue
    }
    const chapter = Number(text)
    if (chapter < 1) {
      fail(entry)
      continue
    }
    numbers.add(chapter)
  }
  if (numbers.size === 0) return undefined
  return new Set([...numbers].sort((a, b) => a - b))
}

/** Parsed `MT_ONLY_CHAPTERS` ("1,3" or "1-3"); `undefined` = no narrowing. Invalid entries are dropped. */
export function chapterSelection(
  env?: Record<string, string | undefined>,
): Set<number> | undefined {
  return parseChapterSelection(env?.MT_ONLY_CHAPTERS ?? '')
}
