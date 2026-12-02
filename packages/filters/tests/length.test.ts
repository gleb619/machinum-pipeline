import { DEFAULT_MIN_CHAPTER_CHARS, type FilterContext, resolveFilter } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://min-length', () => {
  it('keeps strings at least n characters long', () => {
    expect(keeps('filter://min-length/5', 'hello')).toBe(true)
    expect(keeps('filter://min-length/5', 'hello!')).toBe(true)
    expect(keeps('filter://min-length/0', '')).toBe(true)
  })

  it('drops shorter strings', () => {
    expect(keeps('filter://min-length/5', 'hey')).toBe(false)
    expect(keeps('filter://min-length/5', '')).toBe(false)
    expect(keeps('filter://min-length/3', ' a')).toBe(false)
  })

  it('measures UTF-16 code units, so astral characters count twice', () => {
    expect(resolveFilter('filter://min-length/2').params).toEqual({ n: 2 })
    expect(keeps('filter://min-length/2', '😀')).toBe(true)
    expect(keeps('filter://min-length/3', '😀')).toBe(false)
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [5, null, undefined, true, {}, []]) {
      expect(keeps('filter://min-length/0', item), `min-length should drop ${String(item)}`).toBe(
        false,
      )
    }
  })
})

describe('filter://max-length', () => {
  it('keeps strings at most n characters long', () => {
    expect(keeps('filter://max-length/5', 'hello')).toBe(true)
    expect(keeps('filter://max-length/5', 'hey')).toBe(true)
    expect(keeps('filter://max-length/0', '')).toBe(true)
  })

  it('drops longer strings', () => {
    expect(keeps('filter://max-length/5', 'hello!')).toBe(false)
    expect(keeps('filter://max-length/1', '😀')).toBe(false)
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [5, null, undefined, false, {}, ['a']]) {
      expect(keeps('filter://max-length/100', item), `max-length should drop ${String(item)}`).toBe(
        false,
      )
    }
  })
})

describe('length filter params', () => {
  it('requires the length param', () => {
    expect(() => resolveFilter('filter://min-length')).toThrow(/requires parameter 'n'/)
    expect(() => resolveFilter('filter://max-length')).toThrow(/requires parameter 'n'/)
  })

  it('rejects non-numeric and negative lengths', () => {
    expect(() => resolveFilter('filter://min-length/abc')).toThrow(/must be a number/)
    expect(() => resolveFilter('filter://max-length/-1')).toThrow(/must be >= 0/)
  })
})

function chapterLengthContext(
  env: Record<string, string> = {},
  settings: Record<string, unknown> = {},
): FilterContext {
  return { run: { global: { env, settings } } } as unknown as FilterContext
}

function keptAt(length: number, ctx: FilterContext): boolean {
  return keeps('filter://chapter-min-length', 'x'.repeat(length), 'ex-1', ctx)
}

const INVALID_PREPARE_THRESHOLDS: readonly {
  label: string
  env: Record<string, string>
  settings: Record<string, unknown>
  source: RegExp
}[] = [
  {
    label: 'env',
    env: { MT_MIN_CHAPTER_CHARS: 'abc' },
    settings: {},
    source: /env MT_MIN_CHAPTER_CHARS/,
  },
  {
    label: 'setting',
    env: {},
    settings: { 'filter.minChapterChars': 0 },
    source: /filter\.minChapterChars/,
  },
]

describe('filter://chapter-min-length', () => {
  it('uses the core default when neither env nor settings set the threshold', () => {
    const ctx = chapterLengthContext()
    expect(keptAt(DEFAULT_MIN_CHAPTER_CHARS, ctx)).toBe(true)
    expect(keptAt(DEFAULT_MIN_CHAPTER_CHARS - 1, ctx)).toBe(false)
  })

  it('reads the threshold from the env', () => {
    const ctx = chapterLengthContext({ MT_MIN_CHAPTER_CHARS: '5' })
    expect(keptAt(5, ctx)).toBe(true)
    expect(keptAt(4, ctx)).toBe(false)
  })

  it('reads the threshold from the mt.json setting', () => {
    const ctx = chapterLengthContext({}, { 'filter.minChapterChars': 5 })
    expect(keptAt(5, ctx)).toBe(true)
    expect(keptAt(4, ctx)).toBe(false)
  })

  it('lets the env win over the setting', () => {
    const ctx = chapterLengthContext(
      { MT_MIN_CHAPTER_CHARS: '5' },
      { 'filter.minChapterChars': 10 },
    )
    expect(keptAt(5, ctx)).toBe(true)
    expect(keptAt(4, ctx)).toBe(false)
  })

  it('falls through a blank env value to the setting', () => {
    const ctx = chapterLengthContext(
      { MT_MIN_CHAPTER_CHARS: '  ' },
      { 'filter.minChapterChars': 5 },
    )
    expect(keptAt(5, ctx)).toBe(true)
    expect(keptAt(4, ctx)).toBe(false)
  })

  it('falls through a blank setting to the core default', () => {
    const ctx = chapterLengthContext({}, { 'filter.minChapterChars': '  ' })
    expect(keptAt(DEFAULT_MIN_CHAPTER_CHARS, ctx)).toBe(true)
    expect(keptAt(DEFAULT_MIN_CHAPTER_CHARS - 1, ctx)).toBe(false)
  })

  it.each(['abc', '0', '-5', '2.5'])('throws on an invalid env value %j', (value) => {
    const ctx = chapterLengthContext({ MT_MIN_CHAPTER_CHARS: value })
    expect(() => keptAt(200, ctx)).toThrow(/env MT_MIN_CHAPTER_CHARS/)
  })

  it.each(['abc', 0, -5, 2.5])('throws on an invalid setting value %j', (value) => {
    const ctx = chapterLengthContext({}, { 'filter.minChapterChars': value })
    expect(() => keptAt(200, ctx)).toThrow(/filter\.minChapterChars/)
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [5, null, undefined, true, {}, []]) {
      expect(keeps('filter://chapter-min-length', item)).toBe(false)
    }
  })

  it.each(INVALID_PREPARE_THRESHOLDS)(
    'throws from prepare on an invalid $label value with empty input',
    ({ env, settings, source }) => {
      const ctx = chapterLengthContext(env, settings)
      const { filter, params } = resolveFilter('filter://chapter-min-length')
      if (!('prepare' in filter)) {
        throw new Error('chapter-min-length must resolve its threshold in prepare')
      }
      const emptyInput = (async function* () {})()
      expect(() => filter.prepare(emptyInput, params, ctx)).toThrow(source)
    },
  )
})
