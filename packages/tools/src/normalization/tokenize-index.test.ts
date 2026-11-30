import { describe, expect, it } from 'vitest'
import { buildStatFreqReport, tokenizeWords } from './stat-freq.js'
import { INDEX_STOPWORDS, tokenizeIndexText } from './tokenize-index.js'

describe('tokenizeIndexText', () => {
  it('lowercases unicode words and keeps apostrophes inside a word', () => {
    expect(tokenizeWords("Don't STOP — naïve «Ёлка» 42")).toEqual([
      "don't",
      'stop',
      'naïve',
      'ёлка',
      '42',
    ])
  })

  it('removes built-in stopwords while preserving order', () => {
    expect(tokenizeIndexText('The quick brown fox and the lazy dog')).toEqual([
      'quick',
      'brown',
      'fox',
      'lazy',
      'dog',
    ])
  })

  it('accepts extra stopwords on top of the built-in list', () => {
    expect(tokenizeIndexText('salt row and pepper', new Set(['salt']))).toEqual(['row', 'pepper'])
  })

  it('returns an empty array for text with no words', () => {
    expect(tokenizeIndexText('— … !')).toEqual([])
  })

  it('shares the stat-freq tokenizer and stopword source', () => {
    // stat-freq re-exports the shared tokenizer, so the two can never drift.
    expect(tokenizeWords('Alpha BETA')).toEqual(['alpha', 'beta'])
    expect(INDEX_STOPWORDS.has('the')).toBe(true)
    expect(INDEX_STOPWORDS.has('и')).toBe(true)
    const report = buildStatFreqReport(['the quick quick fox'])
    expect(report.words.map((word) => word.word)).toEqual(['quick', 'fox'])
  })
})
