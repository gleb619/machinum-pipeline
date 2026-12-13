import {
  Chapter,
  annotate,
  category,
  defineComposableTool,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  setVariable,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import matter from 'gray-matter'
import { FNV64_MASK, FNV64_OFFSET, FNV64_PRIME } from '../constants.js'
import { toolStageChain } from '../core/stage-chain.js'
import { readNumber as finiteNumber } from '../core/values.js'
import { countWords } from '../normalization/word-counter.js'
import { readChapterDoc, termsOfBody, toChapterBody } from './chapter-doc.js'
import type { ChapterBodyInput, ChapterDoc } from './chapter-doc.js'
import { withDeclaredArgs } from './composable-args.js'

/** Completeness/ordering findings reported by the validator. */
export type BookWarningCode =
  | 'GAP'
  | 'DUPLICATE_NUMBER'
  | 'OUT_OF_ORDER'
  | 'EMPTY_BODY'
  | 'DUPLICATE_TITLE'
  | 'DUPLICATE_PARAGRAPH'

/** A single finding: machine-readable code, the chapter it belongs to, a human message. */
export interface BookWarning {
  code: BookWarningCode
  chapterNumber?: number
  message: string
}

/** One TOC line: chapter number, chapter title and the anchor of its heading. */
export interface BookTocEntry {
  number: number | undefined
  title: string
  anchor: string
}

/** The compiled book: chapters, generated TOC, validation findings. */
export interface BookDoc {
  title: string
  chapters: ChapterDoc[]
  toc: BookTocEntry[]
  warnings: BookWarning[]
}

/** Chapter input: a chapter document, raw chapter markdown, or a domain chapter. */
export type ChapterInput = ChapterDoc | string | Chapter

export interface BookCompilerOptions {
  title?: string
  chapters?: ChapterInput[] | ChapterInput
}

/** Accepted shapes: an options object, a list of chapters, or a single chapter. */
export type BookCompilerInput = BookCompilerOptions | ChapterInput[] | ChapterInput

/** Variable carrying the compiled book document (TOC + warnings) to the `book://` target. */
export const VAR_BOOK = 'book'

/** 64-bit FNV-1a hash, hex encoded. */
function fnv1a64(text: string): string {
  let hash = FNV64_OFFSET
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i))
    hash = (hash * FNV64_PRIME) & FNV64_MASK
  }
  return hash.toString(16).padStart(16, '0')
}

/** Lowercase, strip punctuation, collapse whitespace — so near-duplicates hash alike. */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** GitHub-style anchor for a heading. */
function toAnchor(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
}

/** Heading text of a chapter — falls back to the chapter number, then to a placeholder. */
function headingText(chapter: ChapterDoc): string {
  const title = chapter.chapter.title.trim()
  if (title) return title
  return chapter.number !== undefined ? `Chapter ${chapter.number}` : 'Untitled Chapter'
}

/** Body paragraphs of a chapter document (blank-line separated). */
function bodyParagraphs(chapter: ChapterDoc): string[] {
  return chapter.chapter.content
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
}

/** Chapter number from the heading, mirroring the `chapter-indexer` fallback. */
function numberFromTitle(title: string): number | undefined {
  const match = title.match(/Chapter\s+(\d+)/i)
  if (!match?.[1]) return undefined
  const n = Number(match[1])
  return Number.isFinite(n) ? n : undefined
}

function buildToc(chapters: ChapterDoc[]): BookTocEntry[] {
  return chapters.map((chapter) => {
    const title = headingText(chapter)
    return { number: chapter.number, title, anchor: toAnchor(title) }
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function toWarnings(value: unknown): ChapterDoc['warnings'] {
  return Array.isArray(value) ? (value as ChapterDoc['warnings']) : []
}

/** Coerce one input entry into a chapter document. */
function toChapterDoc(raw: unknown): ChapterDoc | undefined {
  if (typeof raw === 'string') {
    const parsed = readChapterDoc(raw)
    return { ...parsed, number: parsed.number ?? numberFromTitle(parsed.chapter.title) }
  }
  if (!isRecord(raw)) return undefined

  if (raw instanceof Chapter) {
    return {
      number: finiteNumber(raw.meta.index),
      warnings: [],
      chapter: raw,
    }
  }

  // Already a ChapterDoc: { chapter: Chapter, number?, series?, warnings?, meta? }.
  if (isRecord(raw.chapter) && typeof raw.chapter.text === 'string') {
    const chapter = raw.chapter instanceof Chapter ? raw.chapter : new Chapter(raw.chapter as never)
    return {
      number:
        finiteNumber(raw.number) ??
        finiteNumber(raw.index) ??
        finiteNumber(chapter.meta.index) ??
        numberFromTitle(String(chapter.title ?? '')),
      series: typeof raw.series === 'string' ? raw.series : undefined,
      warnings: toWarnings(raw.warnings),
      meta: isRecord(raw.meta) ? raw.meta : undefined,
      chapter,
    }
  }

  // Domain chapter / legacy document-like record: title + body, `index` is its chapter number.
  const title = String(raw.title ?? '')
  const number = finiteNumber(raw.number) ?? finiteNumber(raw.index) ?? numberFromTitle(title)
  const chapter = new Chapter({
    id: typeof raw.id === 'string' ? raw.id : `chapter-${number ?? 0}`,
    meta: { bookId: typeof raw.bookId === 'string' ? raw.bookId : 'book', index: number },
    text: `# ${title}\n\n${toChapterBody(raw.body as ChapterBodyInput)}`,
    terms: termsOfBody(raw.body as ChapterBodyInput),
  })
  return {
    number,
    series: typeof raw.series === 'string' ? raw.series : undefined,
    warnings: toWarnings(raw.warnings),
    chapter,
  }
}

/** Read chapters and the optional book title out of the exchange item. */
function readInput(env: Exchange<BookCompilerInput>): { chapters: ChapterDoc[]; title?: string } {
  const item = itemOf(env) as unknown
  const title = isRecord(item) && typeof item.title === 'string' ? item.title : undefined
  const raw = isRecord(item) && 'chapters' in item ? item.chapters : item
  const list = Array.isArray(raw) ? raw : [raw]
  const chapters: ChapterDoc[] = []
  for (const entry of list) {
    const chapter = toChapterDoc(entry)
    if (chapter) chapters.push(chapter)
  }
  return { chapters, title }
}

function chapterWordTotal(chapters: ChapterDoc[]): number {
  let count = 0
  for (const chapter of chapters) count += countWords(chapter.chapter.content)
  return count
}

/** Frontmatter `wordCount` of a rendered book vs. the words of its chapter bodies. */
export interface BookWordCountCheck {
  declared: number | undefined
  actual: number
}

/** Thrown when a `book.md` frontmatter `wordCount` disagrees with its chapters. */
export class BookWordCountError extends Error {
  constructor(
    readonly declared: number | undefined,
    readonly actual: number,
  ) {
    super(
      declared === undefined
        ? `book.md declares no wordCount; its chapters hold ${actual} words`
        : `book.md wordCount ${declared} does not match the assembled chapters (${actual})`,
    )
    this.name = 'BookWordCountError'
  }
}

/** Words of one rendered chapter section, excluding its `# heading` line. */
function chapterSectionWords(section: string): number {
  return countWords(section.replace(/^\s*#\s.*(?:\n|$)/, ''))
}

/**
 * Recount a rendered book from its own text: the frontmatter `wordCount` against the words of
 * the chapter sections that follow the table of contents.
 */
export function checkBookWordCount(markdown: string): BookWordCountCheck {
  const { data, content } = matter(markdown)
  const sections = content.split(/^---$/m).slice(1)
  return {
    declared: finiteNumber(data.wordCount),
    actual: sections.reduce((sum, section) => sum + chapterSectionWords(section), 0),
  }
}

/** Throw {@link BookWordCountError} unless the frontmatter matches a fresh recount. */
export function assertBookWordCount(markdown: string): number {
  const { declared, actual } = checkBookWordCount(markdown)
  if (declared !== actual) throw new BookWordCountError(declared, actual)
  return actual
}

/** Deterministic checks — no LLM, no side effects. */
function validateChapters(chapters: ChapterDoc[]): BookWarning[] {
  const warnings: BookWarning[] = []

  const numberCounts = new Map<number, number>()
  for (const chapter of chapters) {
    if (chapter.number === undefined) continue
    numberCounts.set(chapter.number, (numberCounts.get(chapter.number) ?? 0) + 1)
  }
  for (const [number, count] of numberCounts) {
    if (count > 1) {
      warnings.push({
        code: 'DUPLICATE_NUMBER',
        chapterNumber: number,
        message: `Chapter number ${number} appears ${count} times`,
      })
    }
  }

  const uniqueNumbers = [...numberCounts.keys()].sort((a, b) => a - b)
  for (let i = 1; i < uniqueNumbers.length; i++) {
    const previous = uniqueNumbers[i - 1] as number
    const current = uniqueNumbers[i] as number
    for (let missing = previous + 1; missing < current; missing++) {
      warnings.push({
        code: 'GAP',
        chapterNumber: missing,
        message: `Chapter ${missing} is missing (between ${previous} and ${current})`,
      })
    }
  }

  let previousNumber: number | undefined
  for (const chapter of chapters) {
    if (chapter.number === undefined) continue
    if (previousNumber !== undefined && chapter.number < previousNumber) {
      warnings.push({
        code: 'OUT_OF_ORDER',
        chapterNumber: chapter.number,
        message: `Chapter ${chapter.number} comes after chapter ${previousNumber}`,
      })
    }
    previousNumber = chapter.number
  }

  for (const chapter of chapters) {
    const empty = chapter.chapter.content.trim().length === 0
    if (empty) {
      warnings.push({
        code: 'EMPTY_BODY',
        chapterNumber: chapter.number,
        message: `Chapter ${chapter.number ?? '?'} "${chapter.chapter.title}" has an empty body`,
      })
    }
  }

  const titleCounts = new Map<string, number>()
  for (const chapter of chapters) {
    const key = chapter.chapter.title.trim().toLowerCase()
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1)
  }
  for (const chapter of chapters) {
    const key = chapter.chapter.title.trim().toLowerCase()
    if ((titleCounts.get(key) ?? 0) > 1) {
      warnings.push({
        code: 'DUPLICATE_TITLE',
        chapterNumber: chapter.number,
        message: `Duplicate chapter title "${chapter.chapter.title}"`,
      })
    }
  }

  const byHash = new Map<
    string,
    { chapterIndex: number; chapterNumber: number | undefined; chapterTitle: string }[]
  >()
  chapters.forEach((chapter, chapterIndex) => {
    for (const paragraph of bodyParagraphs(chapter)) {
      const normalized = normalizeText(paragraph)
      if (!normalized) continue
      const hash = fnv1a64(normalized)
      const occurrences = byHash.get(hash) ?? []
      occurrences.push({
        chapterIndex,
        chapterNumber: chapter.number,
        chapterTitle: chapter.chapter.title,
      })
      byHash.set(hash, occurrences)
    }
  })
  for (const occurrences of byHash.values()) {
    const distinct = new Set(occurrences.map((occurrence) => occurrence.chapterIndex))
    if (distinct.size < 2) continue
    const first = occurrences[0]
    const last = occurrences[occurrences.length - 1]
    if (!first || !last) continue
    warnings.push({
      code: 'DUPLICATE_PARAGRAPH',
      chapterNumber: last.chapterNumber,
      message: `Near-duplicate paragraph in "${first.chapterTitle}" and "${last.chapterTitle}"`,
    })
  }

  return warnings
}

/** Render the book as markdown. Pure — the waypoint target does the writing. */
function renderBook(doc: BookDoc): string {
  const lines: string[] = [
    '---',
    `title: ${JSON.stringify(doc.title)}`,
    `chapterCount: ${doc.chapters.length}`,
    `wordCount: ${chapterWordTotal(doc.chapters)}`,
    '---',
    '',
    '## Table of Contents',
    '',
  ]
  for (const entry of doc.toc) {
    lines.push(`- [${entry.title}](#${entry.anchor})`)
  }
  for (const chapter of doc.chapters) {
    lines.push('')
    lines.push('---')
    lines.push('')
    lines.push(`# ${headingText(chapter)}`)
    for (const paragraph of bodyParagraphs(chapter)) {
      lines.push('')
      lines.push(paragraph)
    }
  }
  const markdown = `${lines.join('\n')}\n`
  assertBookWordCount(markdown)
  return markdown
}

/** Stage payload shared by the `book-compiler` chains: the envelope plus the BookDoc to record. */
type BookRecordState = { env: Exchange<unknown>; doc: BookDoc }

/** Stage payload of `book-compiler-build` after the chapters have been read. */
type BookChapters = { env: Exchange<BookCompilerInput>; chapters: ChapterDoc[]; title?: string }
/** After `toc`: the compiled document, ready for the `book` variable. */
type BookCompiled = BookChapters & { doc: BookDoc }

/** Stage: chapter inputs -> {@link ChapterDoc} list plus an optional book title. */
const bookChaptersStage = defineStage('read-chapters', (env: Exchange<BookCompilerInput>) => ({
  env,
  ...readInput(env),
}))

/** Stage: chapters -> the {@link BookDoc} with its generated table of contents. */
const bookTocStage = defineStage(
  'toc',
  (s: BookChapters): BookCompiled => ({
    ...s,
    doc: {
      title: s.title ?? 'Untitled Book',
      chapters: s.chapters,
      toc: buildToc(s.chapters),
      warnings: [],
    },
  }),
)

/** Stage: findings -> the validated {@link BookDoc} (deterministic checks only). */
const bookFindingsStage = defineStage('validate', (env: Exchange<BookDoc>) => ({
  env,
  doc: {
    ...itemOf(env),
    warnings: [...itemOf(env).warnings, ...validateChapters(itemOf(env).chapters)],
  },
}))

/** Final stage of both chains: the BookDoc becomes the item and the durable `book` variable. */
const bookRecordStage = defineStage('record', (s: BookRecordState) =>
  withItem(setVariable(s.env, VAR_BOOK, s.doc), s.doc),
)

/**
 * `book-compiler-build` stages: `read-chapters` → `toc` → `record`. The `book` variable the
 * `book://` target reads is written by the last stage.
 */
export const bookCompilerBuildStages = [bookChaptersStage, bookTocStage, bookRecordStage] as const

/** Slot `build`: chapter inputs -> BookDoc; records the `book` variable. */
export const bookCompilerBuild = defineTool<BookCompilerInput, BookDoc>({
  name: 'book-compiler-build',
  version: '1.0.0',
  description: 'Assembles chapter inputs into a BookDoc with a generated table of contents.',

  args: [
    itemArg({
      type: 'object',
      description:
        'chapters: a `ChapterDoc`/markdown/`Chapter` list, a single one, or `{ title?, chapters }`',
    }),
    variableArg({
      name: VAR_BOOK,
      type: 'object',
      direction: 'out',
      description: 'compiled BookDoc `{ title, chapters, toc, warnings }` read by `book://`',
    }),
  ],
  annotations: [
    tool('TL248', {
      name: 'book-compiler-build',
      description: 'Assembles chapter inputs into a BookDoc (title, chapters, TOC).',
      refs: [],
    }),
    category(['serializer']),
  ],
  invoke: (env, ctx) =>
    toolStageChain<Exchange<BookCompilerInput>, Exchange<BookDoc>, ToolContext>(
      'book-compiler-build',
      ctx,
      env.id,
      ...bookCompilerBuildStages,
    )(env, ctx),
})

/**
 * `book-compiler-validate` stages: `validate` → `record`, so a metric or checkpoint sees the
 * findings pass separately from the envelope it is recorded into.
 */
export const bookCompilerValidateStages = [bookFindingsStage, bookRecordStage] as const

/** Slot `validate`: deterministic completeness/ordering report; records the `book` variable. */
export const bookCompilerValidate = defineTool<BookDoc, BookDoc>({
  name: 'book-compiler-validate',
  version: '1.0.0',
  description: 'Checks chapter numbering, ordering, titles and paragraph duplication.',

  args: [
    itemArg({ type: 'object', description: 'BookDoc whose chapters are validated' }),
    variableArg({
      name: VAR_BOOK,
      type: 'object',
      direction: 'out',
      description: 'BookDoc with the deterministic warnings appended',
    }),
  ],
  annotations: [
    tool('TL249', {
      name: 'book-compiler-validate',
      description: 'Reports chapter gaps, duplicates, ordering problems and empty bodies.',
      refs: [],
    }),
    category(['validator']),
  ],
  invoke: (env, ctx) =>
    toolStageChain<Exchange<BookDoc>, Exchange<BookDoc>, ToolContext>(
      'book-compiler-validate',
      ctx,
      env.id,
      ...bookCompilerValidateStages,
    )(env, ctx),
})

/** Slot `emit`: BookDoc -> markdown text. Pure — no writes. */
export const bookCompilerEmit = defineTool<BookDoc, string>({
  name: 'book-compiler-emit',
  version: '1.0.0',
  description: 'Renders the compiled book as one markdown document with a table of contents.',

  args: [itemArg({ type: 'object', description: 'BookDoc to render as markdown' })],
  annotations: [
    tool('TL250', {
      name: 'book-compiler-emit',
      description: 'Renders the book as markdown with frontmatter, TOC and chapter separators.',
      refs: [],
    }),
    category(['serializer']),
  ],
  async invoke(env: Exchange<BookDoc>, _ctx: ToolContext): Promise<Exchange<string>> {
    return withItem(env, renderBook(itemOf(env)))
  },
})

/** Slots: `build`, `validate`, `emit`. Override with `bookCompiler.with({ emit: myTool })`. */
export const bookCompiler = annotate(
  withDeclaredArgs(
    defineComposableTool<BookCompilerInput, string, 'build' | 'validate' | 'emit'>({
      name: 'book-compiler',
      version: '1.0.0',
      description:
        'Assembles chapters into one book with a table of contents and a completeness report.',
      slots: { build: bookCompilerBuild, validate: bookCompilerValidate, emit: bookCompilerEmit },
    }),
    [
      itemArg({
        type: 'object',
        description: 'chapters: a `ChapterDoc`/markdown/`Chapter` list or `{ title?, chapters }`',
      }),
      variableArg({
        name: VAR_BOOK,
        type: 'object',
        direction: 'out',
        description: 'compiled BookDoc read by `book://`',
      }),
    ],
  ),
  tool('TL251', {
    name: 'book-compiler',
    description:
      'Assembles chapters into one book with a table of contents and a completeness report.',
    refs: [],
  }),
  category(['serializer']),
)
