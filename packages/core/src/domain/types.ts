/**
 * Domain model type declarations shared by the active-record classes.
 */
import type { Chunk } from './chunk.js'
import type { LineWord, ParagraphLine } from './lines.js'
import type { Paragraph } from './paragraph.js'

/** Splitter: chapter text -> chunk texts. */
export type ChunkBodySplitter = (text: string) => string[]
/** Splitter: chunk text -> paragraph texts. */
export type ParagraphBodySplitter = (text: string) => string[]
/** Splitter: paragraph text -> line texts. */
export type LineBodySplitter = (text: string) => string[]
/** Splitter: line text -> word spans. */
export type LineWordSplitter = (text: string) => WordSpan[]
/** Sync tokenizer: chunk text -> BPE token pieces. */
export type DomainTreeTokenizer = (text: string) => TokenPart[]

/** Options for the in-memory domain tree view. Core stays dependency-free. */
export interface DomainTreeOptions {
  /** Separator line between chunks. Default `---`. */
  separator?: string
  /** Custom chapter-text -> chunk-text splitter. */
  splitChunks?: ChunkBodySplitter
  /** Custom chunk-text -> paragraph-text splitter. */
  splitParagraphs?: ParagraphBodySplitter
  /** Custom paragraph-text -> line-text splitter. */
  splitLines?: LineBodySplitter
  /** Custom line-text -> word-span splitter. */
  splitWords?: LineWordSplitter
  /** Sync tokenizer for the alternate chunk -> tokens descent. */
  tokenize?: DomainTreeTokenizer
}

/** One word within a line: the word text plus its half-open `[start, end)` range. */
export interface WordSpan {
  word: string
  start: number
  end: number
}

/** One BPE/token piece returned by an injected tokenizer. */
export interface TokenPart {
  tokenId: number
  text: string
}

/** Kind of a term reported by the translation model; same vocabulary as a glossary entry type. */
export type ReportedTermType = 'character' | 'place' | 'item' | 'skill' | 'term'

/**
 * One term the model reported in a `<terms>[…]</terms>` block of a translation reply. Raw report,
 * not a glossary entry: `ru` is `null` when the model was unsure, `type` when it was absent or
 * unknown. Nothing here is merged into the glossary by {@link ChapterBody.terms}.
 */
export interface ReportedTerm {
  /** Source-language surface form, as the model wrote it (trimmed). */
  term: string
  /** Model-proposed translation (`null` when unsure or absent). */
  ru: string | null
  /** Model-proposed kind (`null` when absent or not a known type). */
  type: ReportedTermType | null
}

/** Typed text value: read it through {@link ChapterText.value}. */
export interface ChapterText {
  /** Canonical text (markdown body, H1 header, ...). */
  value(): string
}

/** Body content below the H1: the structural descent shared by chunks, paragraphs, lines and words. */
export interface ChapterContent extends ChapterText {
  chunks(opts?: DomainTreeOptions): Chunk[]
  paragraphs(opts?: DomainTreeOptions): Paragraph[]
  lines(opts?: DomainTreeOptions): ParagraphLine[]
  words(opts?: DomainTreeOptions): LineWord[]
}

/**
 * Read-side view over a chapter text, scenario-agnostic: `value()` is the full
 * markdown (H1 + content), `title()` the H1 header, `content()` everything below it.
 */
export interface ChapterBody extends ChapterText {
  /** `# <title>` header line. */
  title(): ChapterText
  /** Markdown body below the H1, with the chunk/paragraph/line/word descent. */
  content(): ChapterContent
  /**
   * Terms the model reported while translating this chapter, first occurrence order. Never
   * `undefined`: `[]` when the chapter carries no report. A raw report — glossary entries and
   * their `pending` proposals are a different thing.
   */
  terms(): ReportedTerm[]
}

/** Chapter header metadata (YAML frontmatter). */
export interface ChapterMetaInit {
  bookId: string
  url?: string
  index?: number
}

/** Constructor input for {@link Book}; every Java field is optional except `id`. */
export interface BookInit {
  id?: string
  uniqueId?: string
  ruName?: string
  enName?: string
  originName?: string
  link?: string
  linkText?: string
  type?: string
  genre?: string[]
  tags?: string[]
  year?: number
  chapters?: number
  author?: string
  description?: string
  imageId?: string
  imageData?: string
  originImageId?: string
  jsonlFileLink?: string
  jsonlFileData?: string
  createdAt?: string
  updatedAt?: string
}

export interface ChapterInit {
  id: string
  text: string
  meta: ChapterMetaInit
  /** Terms reported for this chapter by the translation model (`body().terms()`). */
  terms?: ReportedTerm[]
}

export interface ChunkInit {
  id: string
  chapterId: string
  text: string
  index?: number
  tokenCount?: number
}

export interface ParagraphInit {
  id: string
  chapterId: string
  text: string
  chunkId?: string
  index?: number
}

export interface ParagraphLineInit {
  id: string
  paragraphId: string
  text: string
  index?: number
}

export interface ChapterLineInit {
  id: string
  chapterId: string
  text: string
  index?: number
}

export interface ChapterLineWordInit {
  id: string
  chapterId: string
  lineId: string
  text: string
  index?: number
}

export interface TokenInit {
  id: string
  chunkId: string
  tokenId: number
  text: string
  index?: number
}

/** Chapter identity used by `parseChapterTree` (the markdown supplies `text`). */
export type ChapterTreeInput = Omit<ChapterInit, 'text'>
