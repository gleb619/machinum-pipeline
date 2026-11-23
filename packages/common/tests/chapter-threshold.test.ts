import { describe, expect, it } from 'vitest'
import {
  DEFAULT_THRESHOLD_FACTOR,
  bodyCharsOf,
  chapterBodyOf,
  exceedsThreshold,
  meanLength,
  splitTargetChars,
  thresholdOf,
} from '../src/index.js'

const CHAPTER = '# Chapter 1: Salt Row\n\nArin walked in.\n'

describe('chapterBodyOf / bodyCharsOf', () => {
  it('drops the leading H1 and keeps the rest verbatim', () => {
    expect(chapterBodyOf(CHAPTER)).toBe('\nArin walked in.\n')
    expect(chapterBodyOf('no heading\n')).toBe('no heading\n')
    expect(chapterBodyOf('# Only heading')).toBe('')
  })

  it('measures the body without the heading', () => {
    expect(bodyCharsOf(CHAPTER)).toBe(chapterBodyOf(CHAPTER).length)
    expect(bodyCharsOf(CHAPTER)).toBe(17)
  })
})

describe('meanLength', () => {
  it('averages the values', () => {
    expect(meanLength([100, 200, 300])).toBe(200)
    expect(meanLength([0, 10])).toBe(5)
  })

  it('returns 0 for an empty list instead of NaN', () => {
    expect(meanLength([])).toBe(0)
    expect(Number.isFinite(meanLength([]))).toBe(true)
  })
})

describe('thresholdOf', () => {
  it('multiplies the mean by the default factor', () => {
    expect(DEFAULT_THRESHOLD_FACTOR).toBe(1.5)
    expect(thresholdOf(200)).toBe(300)
  })

  it('accepts a custom factor, including fractional ones', () => {
    expect(thresholdOf(200, 2)).toBe(400)
    expect(thresholdOf(100, 1.25)).toBe(125)
    expect(thresholdOf(0, 3)).toBe(0)
  })
})

describe('exceedsThreshold', () => {
  it('is strictly greater, so the boundary is not oversized', () => {
    expect(exceedsThreshold(301, 300)).toBe(true)
    expect(exceedsThreshold(300, 300)).toBe(false)
    expect(exceedsThreshold(299, 300)).toBe(false)
  })
})

describe('splitTargetChars', () => {
  it('floors a fractional threshold so parts stay whole characters', () => {
    expect(splitTargetChars(120.7)).toBe(120)
    expect(splitTargetChars(300)).toBe(300)
    expect(splitTargetChars(0.9)).toBe(0)
  })
})
