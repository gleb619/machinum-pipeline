import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://non-blank', () => {
  it('keeps lines with visible content, including surrounding whitespace', () => {
    for (const item of ['a', 'hello world', '  x  ', '\t—', '。']) {
      expect(
        keeps('filter://non-blank', item),
        `non-blank should keep ${JSON.stringify(item)}`,
      ).toBe(true)
    }
  })

  it('drops empty and whitespace-only strings', () => {
    for (const item of ['', ' ', '   ', '\t', '\n', '\r\n', ' \t\n ']) {
      expect(
        keeps('filter://non-blank', item),
        `non-blank should drop ${JSON.stringify(item)}`,
      ).toBe(false)
    }
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [0, 123, null, undefined, true, {}, [' ']]) {
      expect(keeps('filter://non-blank', item), `non-blank should drop ${String(item)}`).toBe(false)
    }
  })
})
