import { Token } from './chapter-line.js'
import {
  defaultSplitParagraphs,
  defineHidden,
  defineTextAccessor,
  mergeOptions,
  normalizeBlock,
  serializeParagraphs,
} from './helpers.js'
import { Paragraph } from './paragraph.js'
import type { ChunkInit, DomainTreeOptions } from './types.js'

/** Chunk — token-bounded slice of a chapter's content. */
export class Chunk {
  id: string
  chapterId: string
  declare text: string
  index?: number
  tokenCount?: number

  private _options!: DomainTreeOptions
  private _sourceText!: string
  private _paragraphs: Paragraph[] | undefined

  constructor(init: ChunkInit, options: DomainTreeOptions = {}) {
    this.id = init.id
    this.chapterId = init.chapterId
    defineHidden(this, '_sourceText', normalizeBlock(init.text))
    defineHidden(this, '_options', { ...options })
    defineHidden(this, '_paragraphs', undefined)
    if (init.index !== undefined) this.index = init.index
    if (init.tokenCount !== undefined) this.tokenCount = init.tokenCount
    defineTextAccessor(
      this,
      () =>
        this._paragraphs === undefined ? this._sourceText : serializeParagraphs(this._paragraphs),
      (value) => {
        this._sourceText = normalizeBlock(value)
        this._paragraphs = undefined
      },
    )
  }

  /** Descend chunk -> paragraphs. */
  paragraphs(opts: DomainTreeOptions = {}): Paragraph[] {
    mergeOptions(this._options, opts)
    if (this._paragraphs === undefined || opts.splitParagraphs !== undefined) {
      const splitParagraphs = this._options.splitParagraphs ?? defaultSplitParagraphs
      this._paragraphs = splitParagraphs(this.text).map(
        (text, index) =>
          new Paragraph(
            {
              id: `${this.id}:p${index}`,
              chapterId: this.chapterId,
              chunkId: this.id,
              text,
              index,
            },
            this._options,
          ),
      )
    }
    return this._paragraphs
  }

  /** Alternate descent chunk -> tokens (requires an injected tokenizer). */
  tokens(): Token[] {
    const tokenize = this._options.tokenize
    if (tokenize === undefined) {
      throw new Error('Chunk.tokens(): no tokenizer configured; pass tokenize in the tree options')
    }
    return tokenize(this.text).map(
      (part, index) =>
        new Token({
          id: `${this.id}:t${index}`,
          chunkId: this.id,
          tokenId: part.tokenId,
          text: part.text,
          index,
        }),
    )
  }

  /** Plain wire-shape snapshot. */
  toChunk(): Chunk {
    const init: ChunkInit = { id: this.id, chapterId: this.chapterId, text: this.text }
    if (this.index !== undefined) init.index = this.index
    if (this.tokenCount !== undefined) init.tokenCount = this.tokenCount
    return new Chunk(init, this._options)
  }
}
