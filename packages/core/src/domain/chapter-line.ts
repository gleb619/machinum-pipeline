import { normalizeLineText, wordSpans } from './helpers.js'
import type {
  ChapterLineInit,
  ChapterLineWordInit,
  TokenInit,
} from './types.js'

/** ChapterLine — a line addressed directly under a chapter, without the paragraph rung. */
export class ChapterLine {
  id: string
  chapterId: string
  text: string
  index?: number

  constructor(init: ChapterLineInit) {
    this.id = init.id
    this.chapterId = init.chapterId
    this.text = normalizeLineText(init.text)
    if (init.index !== undefined) this.index = init.index
  }

  /** Descend chapter line -> words. */
  words(): ChapterLineWord[] {
    return wordSpans(this.text).map(
      (span, index) =>
        new ChapterLineWord({
          id: `${this.id}:w${index}`,
          chapterId: this.chapterId,
          lineId: this.id,
          text: span.word,
          index,
        }),
    )
  }
}

/** ChapterLineWord — one word of a {@link ChapterLine}. */
export class ChapterLineWord {
  id: string
  chapterId: string
  lineId: string
  text: string
  index?: number

  constructor(init: ChapterLineWordInit) {
    this.id = init.id
    this.chapterId = init.chapterId
    this.lineId = init.lineId
    this.text = init.text
    if (init.index !== undefined) this.index = init.index
  }
}

/** Token — one tiktoken-style BPE token of a chunk (alternate descent from `Chunk`). */
export class Token {
  id: string
  chunkId: string
  tokenId: number
  text: string
  index?: number

  constructor(init: TokenInit) {
    this.id = init.id
    this.chunkId = init.chunkId
    this.tokenId = init.tokenId
    this.text = init.text
    if (init.index !== undefined) this.index = init.index
  }

  /** Plain wire-shape snapshot. */
  toToken(): Token {
    const init: TokenInit = {
      id: this.id,
      chunkId: this.chunkId,
      tokenId: this.tokenId,
      text: this.text,
    }
    if (this.index !== undefined) init.index = this.index
    return new Token(init)
  }
}
