import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://no-typo-symbols', () => {
  it('drops mojibake lines', () => {
    for (const item of ['Ã¢Â€Â™', 'Ã©', 'â€™', 'Â«quoteÂ»', 'Ã¢Â€ÂœHelloÃ¢Â€Â\ud83d']) {
      expect(keeps('filter://no-typo-symbols', item), `typo-symbols should drop ${item}`).toBe(
        false,
      )
    }
  })

  it('drops U+FFFD replacement characters', () => {
    expect(keeps('filter://no-typo-symbols', 'bro\ufffdken')).toBe(false)
    expect(keeps('filter://no-typo-symbols', '\ufffd\ufffd\ufffd')).toBe(false)
  })

  it('drops Zalgo text', () => {
    const zalgo = 'Z\u0334\u0332\u0301a\u0337l\u0336g\u0308o\u0311'
    expect(keeps('filter://no-typo-symbols', zalgo)).toBe(false)
  })

  it('drops emoji and punctuation walls', () => {
    for (const item of ['😀😀😀😀', '❤️❤️❤️', '◆◆◆◆◆', '——————']) {
      expect(keeps('filter://no-typo-symbols', item), `typo-symbols should drop ${item}`).toBe(
        false,
      )
    }
  })

  it('keeps prose, short separators and accented words', () => {
    for (const item of [
      'The story is fine.',
      '42',
      'café',
      'naïve résumé',
      'Itâ€™s a typo in the source', // one mojibake pair inside a real sentence
      '--',
      '...',
      '***',
      '«Hello»',
    ]) {
      expect(
        keeps('filter://no-typo-symbols', item),
        `typo-symbols should keep ${JSON.stringify(item)}`,
      ).toBe(true)
    }
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [1, null, undefined, false, {}, []]) {
      expect(
        keeps('filter://no-typo-symbols', item),
        `typo-symbols should drop ${String(item)}`,
      ).toBe(false)
    }
  })
})
