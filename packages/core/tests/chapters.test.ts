import { describe, expect, it } from 'vitest'
import { chapterHeadingNumber, chapterSelection, parseChapterSelection } from '../src/chapters.js'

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

describe('parseChapterSelection', () => {
  it('accepts ranges, duplicates, and whitespace', () => {
    expect(parseChapterSelection('1,3-5,5')).toEqual(new Set([1, 3, 4, 5]))
    expect(parseChapterSelection(' 2 , 2-4 ')).toEqual(new Set([2, 3, 4]))
    expect(parseChapterSelection('5-5')).toEqual(new Set([5]))
  })

  it('drops invalid entries when not strict', () => {
    expect(parseChapterSelection('1,x,0,-2,3.5,4-2,1,,2')).toEqual(new Set([1, 2]))
  })

  it('throws on invalid entries when strict', () => {
    for (const value of ['x', '0', '-1', '3.5', '4-2', '1e2', '0x10']) {
      expect(() => parseChapterSelection(value, { strict: true })).toThrow(
        /invalid chapter selection/,
      )
    }
  })

  it('returns undefined when nothing valid remains', () => {
    expect(parseChapterSelection('')).toBeUndefined()
    expect(parseChapterSelection('x')).toBeUndefined()
  })
})

describe('chapterSelection', () => {
  it('parses a comma list', () => {
    expect(chapterSelection({ MT_ONLY_CHAPTERS: '1, 3' })).toEqual(new Set([1, 3]))
  })

  it('drops non-integer and non-positive entries', () => {
    expect(chapterSelection({ MT_ONLY_CHAPTERS: '1,x,0,-2,3.5' })).toEqual(new Set([1]))
  })

  it('expands ranges', () => {
    expect(chapterSelection({ MT_ONLY_CHAPTERS: '1-3,5' })).toEqual(new Set([1, 2, 3, 5]))
  })

  it('undefined when nothing valid remains', () => {
    expect(chapterSelection({ MT_ONLY_CHAPTERS: 'x' })).toBeUndefined()
    expect(chapterSelection({ MT_ONLY_CHAPTERS: '' })).toBeUndefined()
    expect(chapterSelection({})).toBeUndefined()
    expect(chapterSelection()).toBeUndefined()
    expect(chapterSelection(undefined)).toBeUndefined()
  })
})
