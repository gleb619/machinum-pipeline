import { describe, expect, it } from 'vitest'
import { chapterFileMatch, chapterLanguageFromDir } from '../src/chapters.js'

describe('chapterFileMatch', () => {
  it('reads the number from `chapterN.md`', () => {
    expect(chapterFileMatch('chapter7.md')).toEqual({ num: 7 })
  })

  it('reads the inline language from `chapter-1.en.md`', () => {
    expect(chapterFileMatch('chapter-1.en.md')).toEqual({ num: 1, lang: 'en' })
  })

  it('accepts an underscore separator', () => {
    expect(chapterFileMatch('chapter_03.md')).toEqual({ num: 3 })
  })

  it('accepts a space separator', () => {
    expect(chapterFileMatch('chapter 4.md')).toEqual({ num: 4 })
  })

  it('rejects a name without a number', () => {
    expect(chapterFileMatch('chapters.md')).toBeUndefined()
    expect(chapterFileMatch('notes.md')).toBeUndefined()
  })
})

describe('chapterLanguageFromDir', () => {
  it('returns undefined for the root directory', () => {
    expect(chapterLanguageFromDir('')).toBeUndefined()
  })

  it('returns the deepest path segment', () => {
    expect(chapterLanguageFromDir('en/ru')).toBe('ru')
  })
})
