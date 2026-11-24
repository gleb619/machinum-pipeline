import {
  defaultSplitLines,
  defineHidden,
  defineTextAccessor,
  lineTexts,
  normalizeBlock,
} from './helpers.js'
import { ParagraphLine } from './lines.js'
import type { DomainTreeOptions, ParagraphInit } from './types.js'

/** Paragraph — blank-line separated block within a chunk or a chapter. */
export class Paragraph {
  id: string
  chapterId: string
  chunkId?: string
  index?: number
  declare text: string

  private _options!: DomainTreeOptions
  private _sourceText!: string
  private _lines: ParagraphLine[] | undefined

  constructor(init: ParagraphInit, options: DomainTreeOptions = {}) {
    this.id = init.id
    this.chapterId = init.chapterId
    if (init.chunkId !== undefined) this.chunkId = init.chunkId
    if (init.index !== undefined) this.index = init.index
    defineHidden(this, '_sourceText', normalizeBlock(init.text))
    defineHidden(this, '_options', { ...options })
    defineHidden(this, '_lines', undefined)
    defineTextAccessor(
      this,
      () =>
        this._lines === undefined
          ? this._sourceText
          : this._lines.map((line) => line.text).join('\n'),
      (value) => {
        this._sourceText = normalizeBlock(value)
        this._lines = undefined
      },
    )
  }

  /** Descend paragraph -> lines. */
  get lines(): ParagraphLine[] {
    if (this._lines === undefined) {
      const splitLines = this._options.splitLines ?? defaultSplitLines
      this._lines = splitLines(this._sourceText).map(
        (text, index) =>
          new ParagraphLine(
            { id: `${this.id}:l${index}`, paragraphId: this.id, text, index },
            this._options,
          ),
      )
    }
    return this._lines
  }

  /** Replace every line with the given text(s). */
  setText(input: string | string[]): void {
    this._lines = lineTexts(input).map(
      (text, index) =>
        new ParagraphLine(
          { id: `${this.id}:l${index}`, paragraphId: this.id, text, index },
          this._options,
        ),
    )
  }

  /** Insert line(s) at `index`. */
  insertLine(index: number, input: string | string[]): void {
    const lines = this.lines
    if (index < 0 || index > lines.length) {
      throw new RangeError(`Paragraph.insertLine: index ${index} out of range`)
    }
    const inserted = lineTexts(input).map(
      (text, offset) =>
        new ParagraphLine(
          {
            id: `${this.id}:l${index + offset}`,
            paragraphId: this.id,
            text,
            index: index + offset,
          },
          this._options,
        ),
    )
    lines.splice(index, 0, ...inserted)
    this._renumberLines()
  }

  /** Remove the line at `index`. */
  removeLine(index: number): void {
    const lines = this.lines
    if (index < 0 || index >= lines.length) {
      throw new RangeError(`Paragraph.removeLine: index ${index} out of range`)
    }
    lines.splice(index, 1)
    this._renumberLines()
  }

  /** Plain wire-shape snapshot. */
  toParagraph(): Paragraph {
    const init: ParagraphInit = { id: this.id, chapterId: this.chapterId, text: this.text }
    if (this.chunkId !== undefined) init.chunkId = this.chunkId
    if (this.index !== undefined) init.index = this.index
    return new Paragraph(init, this._options)
  }

  _renumberLines(): void {
    this._lines?.forEach((line, index) => {
      line.id = `${this.id}:l${index}`
      line.index = index
    })
  }
}
