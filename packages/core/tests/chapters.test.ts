import { describe, expect, it } from 'vitest'
import { chapterHeadingNumber, chapterSelection } from '../src/chapters.js'

describe('chapterHeadingNumber', () => {
  it('reads an English heading', () => {
    expect(chapterHeadingNumber('# Chapter 3: The Start\n\nbody')).toBe(3)
  })

  it('reads a Russian heading', () => {
    expect(chapterHeadingNumber('# Глава 5\n\nтекст')).toBe(5)
  })

  it('finds the heading after front matter or other lines', () => {
    expect(chapterHeadingNumber('---\ntitle: x\n---\n\n# Chapter 12\n')).toBe(12)
  })

  it('needs the heading at line start', () => {
    expect(chapterHeadingNumber('see # Chapter 9 inline')).toBeUndefined()
  })

  it('ignores a heading whose number runs into letters', () => {
    expect(chapterHeadingNumber('# Chapter 9abc')).toBeUndefined()
  })

  it('undefined without a chapter heading', () => {
    expect(chapterHeadingNumber('# Plot\n\nNotes.')).toBeUndefined()
    expect(chapterHeadingNumber('')).toBeUndefined()
  })
})

describe('chapterSelection', () => {
  it('parses a comma list', () => {
    expect(chapterSelection({ MT_ONLY_CHAPTERS: '1, 3' })).toEqual(new Set([1, 3]))
  })

  it('drops non-integer and non-positive entries', () => {
    expect(chapterSelection({ MT_ONLY_CHAPTERS: '1,x,0,-2,3.5' })).toEqual(new Set([1]))
  })

  it('undefined when nothing valid remains', () => {
    expect(chapterSelection({ MT_ONLY_CHAPTERS: 'x' })).toBeUndefined()
    expect(chapterSelection({ MT_ONLY_CHAPTERS: '' })).toBeUndefined()
    expect(chapterSelection({})).toBeUndefined()
    expect(chapterSelection()).toBeUndefined()
    expect(chapterSelection(undefined)).toBeUndefined()
  })
})
