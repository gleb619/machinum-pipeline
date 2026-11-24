import { defineHidden, defineTextAccessor, normalizeLineText, wordSpans } from './helpers.js'
import type { DomainTreeOptions, ParagraphLineInit, WordSpan } from './types.js'

/** ParagraphLine — a single line within a paragraph. */
export class ParagraphLine {
  id: string
  paragraphId: string
  index?: number
  declare text: string

  private _options!: DomainTreeOptions
  private _text!: string

  constructor(init: ParagraphLineInit, options: DomainTreeOptions = {}) {
    this.id = init.id
    this.paragraphId = init.paragraphId
    if (init.index !== undefined) this.index = init.index
    defineHidden(this, '_text', normalizeLineText(init.text))
    defineHidden(this, '_options', { ...options })
    defineTextAccessor(
      this,
      () => this._text,
      (value) => {
        this._text = normalizeLineText(value)
      },
    )
  }

  /** Descend line -> words. */
  words(): LineWord[] {
    return this._spans().map(
      (span, index) =>
        new LineWord(
          {
            id: `${this.id}:w${index}`,
            paragraphId: this.paragraphId,
            lineId: this.id,
            text: span.word,
            index,
          },
          this,
          index,
        ),
    )
  }

  /** Word text at `index` (`''` when out of range). */
  wordAt(index: number): string {
    return this._spans()[index]?.word ?? ''
  }

  /** Replace the word at `index`, keeping surrounding spacing. */
  replaceWord(index: number, value: string): void {
    const span = this._spans()[index]
    if (span === undefined) {
      throw new RangeError(`ParagraphLine.replaceWord: index ${index} out of range`)
    }
    this._text = `${this._text.slice(0, span.start)}${value}${this._text.slice(span.end)}`
  }

  /** Plain wire-shape snapshot. */
  toLine(): ParagraphLine {
    const init: ParagraphLineInit = {
      id: this.id,
      paragraphId: this.paragraphId,
      text: this.text,
    }
    if (this.index !== undefined) init.index = this.index
    return new ParagraphLine(init, this._options)
  }

  _spans(): WordSpan[] {
    const splitWords = this._options.splitWords ?? wordSpans
    return splitWords(this._text)
  }
}

/** LineWord — one word within a line (the smallest rung of the Structure Ladder). */
export class LineWord {
  id: string
  paragraphId: string
  lineId: string
  index?: number
  declare text: string

  private _text!: string
  private _line: ParagraphLine | undefined
  private _wordIndex!: number

  constructor(
    init: { id: string; paragraphId: string; lineId: string; text: string; index?: number },
    line: ParagraphLine | undefined = undefined,
    wordIndex = 0,
  ) {
    this.id = init.id
    this.paragraphId = init.paragraphId
    this.lineId = init.lineId
    defineHidden(this, '_text', init.text)
    if (init.index !== undefined) this.index = init.index
    defineHidden(this, '_line', line)
    defineHidden(this, '_wordIndex', wordIndex)
    defineTextAccessor(
      this,
      () => (this._line === undefined ? this._text : this._line.wordAt(this._wordIndex)),
      (value) => {
        if (this._line === undefined) {
          this._text = value
        } else {
          this._line.replaceWord(this._wordIndex, value)
        }
      },
    )
  }

  /** Plain wire-shape snapshot. */
  toWord(): LineWord {
    const init = {
      id: this.id,
      paragraphId: this.paragraphId,
      lineId: this.lineId,
      text: this.text,
    }
    const word = new LineWord(init)
    if (this.index !== undefined) word.index = this.index
    return word
  }
}
