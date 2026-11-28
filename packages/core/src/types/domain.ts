/**
 * Domain model — active-record style.
 *
 * Every entity carries a stable `id` (a filename for persisted entities) and its
 * own `text`. Entities know how to descend the Structure Ladder themselves, so a
 * pipeline can do `chapter.chunks()[0].paragraphs()[0].lines[0].words()` without
 * importing the tree views:
 *
 *   Chapter.text        full markdown (`# title` + content)
 *   Chapter.body()      chapter body view (`value` / `title` / `content` / `terms`)
 *   Chunk.text          chunk body
 *   Chunk.paragraphs()  chunk -> paragraphs
 *   Paragraph.text      paragraph block
 *   Paragraph.lines     paragraph -> lines
 *   ParagraphLine.text  single line
 *   ParagraphLine.words() line -> words
 *   LineWord.text       single word
 *
 * Implementation lives in `./domain/`; this module keeps the historical
 * import path and export surface.
 */
export { Book, ChapterMeta } from '../domain/book.js'
export {
  ChapterLine,
  ChapterLineWord,
  Token,
} from '../domain/chapter-line.js'
export { Chapter } from '../domain/chapter.js'
export { Chunk } from '../domain/chunk.js'
export { ParagraphLine, LineWord } from '../domain/lines.js'
export { Paragraph } from '../domain/paragraph.js'
export type {
  BookInit,
  ChapterBody,
  ChapterContent,
  ChapterInit,
  ChapterLineInit,
  ChapterLineWordInit,
  ChapterMetaInit,
  ChapterText,
  ChapterTreeInput,
  ChunkBodySplitter,
  ChunkInit,
  DomainTreeOptions,
  DomainTreeTokenizer,
  LineBodySplitter,
  LineWordSplitter,
  ParagraphBodySplitter,
  ParagraphInit,
  ParagraphLineInit,
  ReportedTerm,
  ReportedTermType,
  TokenInit,
  TokenPart,
  WordSpan,
} from '../domain/types.js'
