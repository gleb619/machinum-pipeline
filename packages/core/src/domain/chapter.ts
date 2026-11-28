import { DEFAULT_CHUNK_SEPARATOR } from '../text-split.js'
import { ChapterMeta } from './book.js'
import { Chunk } from './chunk.js'
import {
  defaultSplitChunks,
  defineHidden,
  defineTextAccessor,
  mergeOptions,
  normalizeBlock,
  normalizeNewlines,
  readHeading,
  serializeChunks,
} from './helpers.js'
import type { ParagraphLine } from './lines.js'
import type { LineWord } from './lines.js'
import type { Paragraph } from './paragraph.js'
import type {
  ChapterBody,
  ChapterContent,
  ChapterInit,
  ChapterMetaInit,
  ChapterText,
  DomainTreeOptions,
  ReportedTerm,
} from './types.js'

/** {@link ChapterText} over a reader callback, so later mutations stay visible. */
class TextValue implements ChapterText {
  readonly #read: () => string

  constructor(read: () => string) {
    this.#read = read
  }

  value(): string {
    return this.#read()
  }
}

/** {@link ChapterContent} over a live {@link Chapter}. */
class ContentValue implements ChapterContent {
  readonly #chapter: Chapter

  constructor(chapter: Chapter) {
    this.#chapter = chapter
  }

  value(): string {
    return this.#chapter.content
  }

  chunks(opts: DomainTreeOptions = {}): Chunk[] {
    return this.#chapter.chunks(opts)
  }

  paragraphs(opts: DomainTreeOptions = {}): Paragraph[] {
    return this.#chapter.paragraphs(opts)
  }

  lines(opts: DomainTreeOptions = {}): ParagraphLine[] {
    return this.#chapter.lines(opts)
  }

  words(opts: DomainTreeOptions = {}): LineWord[] {
    return this.#chapter.words(opts)
  }
}

/** {@link ChapterBody}: `value()` is H1 + content, `title()` the H1, `content()` the rest. */
class BodyValue implements ChapterBody {
  readonly #chapter: Chapter
  readonly #content: ContentValue

  constructor(chapter: Chapter) {
    this.#chapter = chapter
    this.#content = new ContentValue(chapter)
  }

  value(): string {
    return this.#chapter.text
  }

  title(): ChapterText {
    return new TextValue(() => `# ${this.#chapter.title}`)
  }

  content(): ChapterContent {
    return this.#content
  }

  terms(): ReportedTerm[] {
    return this.#chapter.terms
  }
}

/**
 * Defensive copy of a reported-terms list: the chapter never hands out (or keeps) a caller's
 * array. An absent report is `[]`, so `terms()` is never `undefined`.
 */
function copyReportedTerms(terms: readonly ReportedTerm[] | undefined): ReportedTerm[] {
  return (terms ?? []).map((term) => ({ ...term }))
}

/**
 * Chapter — `id` is its filename, `meta` is the YAML header, `text` is the full
 * markdown (`# title` + content). `body()` exposes the read-side
 * {@link ChapterBody} view; the split methods descend the Structure Ladder.
 */
export class Chapter {
  id: string
  meta: ChapterMeta
  declare text: string
  /** Terms the model reported for this chapter (`[]` when it reported none). */
  declare terms: ReportedTerm[]

  private _options!: DomainTreeOptions
  private _sourceText!: string
  private _chunks: Chunk[] | undefined
  private _terms!: ReportedTerm[]

  constructor(init: ChapterInit, options: DomainTreeOptions = {}) {
    this.id = init.id
    this.meta = new ChapterMeta(init.meta)
    defineHidden(this, '_sourceText', normalizeBlock(init.text))
    defineHidden(this, '_options', { ...options })
    defineHidden(this, '_chunks', undefined)
    defineHidden(this, '_terms', copyReportedTerms(init.terms))
    // Own enumerable accessor, like `text`: the report belongs to the plain wire shape, so a
    // checkpointed or JSON-cloned chapter still carries it.
    Object.defineProperty(this, 'terms', {
      enumerable: true,
      configurable: true,
      get: () => copyReportedTerms(this._terms),
    })
    defineTextAccessor(
      this,
      () => {
        if (this._chunks === undefined) return this._sourceText
        const body = serializeChunks(
          this._chunks,
          this._options.separator ?? DEFAULT_CHUNK_SEPARATOR,
        )
        const heading = readHeading(this._sourceText)
        if (heading === undefined) return body
        return body.length > 0 ? `# ${heading.title}\n\n${body}` : `# ${heading.title}`
      },
      (value) => {
        this._sourceText = normalizeBlock(value)
        this._chunks = undefined
      },
    )
  }

  /** H1 title, parsed from {@link Chapter.text}. */
  get title(): string {
    return readHeading(this._sourceText)?.title ?? ''
  }

  /** Rewrites the H1 line (prepends one when the text has no heading). */
  set title(value: string) {
    const heading = readHeading(this.text)
    const next = `# ${value}`
    if (heading === undefined) {
      this.text = this.text.length > 0 ? `${next}\n\n${this.text}` : next
      return
    }
    const lines = normalizeNewlines(this.text).split('\n')
    lines[heading.contentStart - 1] = next
    this.text = lines.join('\n')
    this._chunks = undefined
  }

  /** Markdown below the H1 (all of the text when there is no heading). */
  get content(): string {
    if (this._chunks !== undefined) {
      return serializeChunks(this._chunks, this._options.separator ?? DEFAULT_CHUNK_SEPARATOR)
    }
    const heading = readHeading(this._sourceText)
    if (heading === undefined) return this._sourceText
    return normalizeNewlines(this._sourceText)
      .split('\n')
      .slice(heading.contentStart)
      .join('\n')
      .trim()
  }

  /** Replaces the content below the H1; the title is preserved. */
  set content(value: string) {
    const next = normalizeBlock(value)
    const heading = readHeading(this._sourceText)
    this._sourceText = heading === undefined ? next : `# ${heading.title}\n\n${next}`
    this._chunks = undefined
  }

  /** Read-side body view (`value` / `title` / `content`). */
  body(): ChapterBody {
    return new BodyValue(this)
  }

  /** Descend chapter -> chunks. */
  chunks(opts: DomainTreeOptions = {}): Chunk[] {
    mergeOptions(this._options, opts)
    if (
      this._chunks === undefined ||
      opts.splitChunks !== undefined ||
      opts.separator !== undefined
    ) {
      const separator = this._options.separator ?? DEFAULT_CHUNK_SEPARATOR
      const splitChunks =
        this._options.splitChunks ?? ((text: string) => defaultSplitChunks(text, separator))
      this._chunks = splitChunks(this.content).map(
        (text, index) =>
          new Chunk({ id: `${this.id}:c${index}`, chapterId: this.id, text, index }, this._options),
      )
    }
    return this._chunks
  }

  /** Chapter -> paragraphs (flattened in document order). */
  paragraphs(opts: DomainTreeOptions = {}): Paragraph[] {
    return this.chunks(opts).flatMap((chunk) => chunk.paragraphs(opts))
  }

  /** Chapter -> lines (flattened in document order). */
  lines(opts: DomainTreeOptions = {}): ParagraphLine[] {
    return this.paragraphs(opts).flatMap((paragraph) => paragraph.lines)
  }

  /** Chapter -> words (flattened in document order). */
  words(opts: DomainTreeOptions = {}): LineWord[] {
    return this.lines(opts).flatMap((line) => line.words())
  }

  /** Set one metadata value. Returns `this` for chaining. */
  setMeta<K extends keyof ChapterMetaInit>(key: K, value: ChapterMetaInit[K] | undefined): this {
    this.meta.set(key, value)
    return this
  }

  /** Merge a partial metadata block. Returns `this` for chaining. */
  patchMeta(partial: Partial<ChapterMetaInit>): this {
    this.meta.patch(partial)
    return this
  }

  /** Read the metadata block. */
  getMeta(): ChapterMetaInit {
    return this.meta.toObject()
  }

  /** Full markdown (`# title` + content). */
  toMarkdown(): string {
    return this.text
  }

  /** Plain wire-shape snapshot. */
  toChapter(): Chapter {
    return new Chapter(this.toInit(), this._options)
  }

  /** Constructor input for this chapter. */
  toInit(): ChapterInit {
    return { id: this.id, meta: this.meta.toObject(), text: this.text, terms: this.terms }
  }
}
