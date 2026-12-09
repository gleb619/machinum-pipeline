import { describe, expect, it } from 'vitest'
import { parseVltFind } from '../../server/utils/secrets-vlt.js'

describe('parseVltFind', () => {
  it('reads the NAME column by header offsets and ignores the header, ids and labels', () => {
    const stdout = [
      'ID     NAME           LABELS',
      '1      openrouter     llm,paid',
      '2      serve-token    ',
      '3      spaced name    label',
      '',
    ].join('\n')

    expect(parseVltFind(stdout)).toEqual(['openrouter', 'serve-token', 'spaced name'])
  })

  it('keeps runs of two or more spaces inside a name', () => {
    const stdout = [
      'ID     NAME              LABELS',
      '1      single space       llm',
      '2      double  spaced     llm',
      '',
    ].join('\n')

    expect(parseVltFind(stdout)).toEqual(['double  spaced', 'single space'])
  })

  it('returns an empty list for empty and header-only output', () => {
    expect(parseVltFind('')).toEqual([])
    expect(parseVltFind('ID  NAME  LABELS\n')).toEqual([])
  })

  it('ignores ANSI escape sequences', () => {
    const stdout = [
      '\u001b[1mID     NAME           LABELS\u001b[0m',
      '\u001b[32m1\u001b[0m      openrouter     llm,paid',
      '\u001b[32m2\u001b[0m      spaced name    label',
      '',
    ].join('\n')

    expect(parseVltFind(stdout)).toEqual(['openrouter', 'spaced name'])
  })

  it('falls back to column splitting when the header is missing', () => {
    const stdout = ['1  openrouter  llm', '2  serve-token', ''].join('\n')

    expect(parseVltFind(stdout)).toEqual(['openrouter', 'serve-token'])
  })
})
