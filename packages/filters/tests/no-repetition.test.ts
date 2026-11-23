import { resolveFilter } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://no-repetition', () => {
  it('drops the character-spam samples from the spec', () => {
    for (const item of [
      'AAAAAAAA',
      'AHAHAHAH',
      'Awoooooo',
      '-------',
      '_______',
      '.....',
      '*******',
    ]) {
      expect(keeps('filter://no-repetition', item), `no-repetition should drop ${item}`).toBe(false)
    }
  })

  it('drops runs with padded surrounding whitespace', () => {
    expect(keeps('filter://no-repetition', '   AAAAAAAA   ')).toBe(false)
    expect(keeps('filter://no-repetition', '\n-------------')).toBe(false)
  })

  it('keeps real words and prose that repeat letters', () => {
    for (const item of [
      'Mississippi',
      'The night was dark.',
      'Hahaha, he said.',
      'Aha!',
      '...',
      '---',
    ]) {
      expect(
        keeps('filter://no-repetition', item),
        `no-repetition should keep ${JSON.stringify(item)}`,
      ).toBe(true)
    }
  })

  it('honours the min length option', () => {
    expect(resolveFilter('filter://no-repetition').params).toEqual({ min: 8 })
    expect(resolveFilter('filter://no-repetition?min=12').params).toEqual({ min: 12 })
    expect(keeps('filter://no-repetition?min=12', 'AHAHAHAH')).toBe(true)
    expect(keeps('filter://no-repetition?min=12', 'AHAHAHAHAHAH')).toBe(false)
    expect(keeps('filter://no-repetition?min=4', '****')).toBe(false)
    expect(keeps('filter://no-repetition?min=4', '***')).toBe(true)
  })

  it('rejects bad option values early', () => {
    expect(() => resolveFilter('filter://no-repetition?min=abc')).toThrow(/must be a number/)
    expect(() => resolveFilter('filter://no-repetition?min=0')).toThrow(/must be >= 1/)
    expect(() => resolveFilter('filter://no-repetition?max=8')).toThrow(/has no option 'max'/)
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [123, null, undefined, true, {}, []]) {
      expect(
        keeps('filter://no-repetition', item),
        `no-repetition should drop ${String(item)}`,
      ).toBe(false)
    }
  })
})
