import { describe, expect, it } from 'vitest'
import { parseVltFind } from '../../server/utils/secrets-vlt.js'

describe('parseVltFind', () => {
  it('reads the NAME column and ignores the header, ids and labels', () => {
    const stdout = [
      'ID     NAME           LABELS',
      '1      openrouter     llm,paid',
      '2      serve-token    ',
      '3      spaced name    label',
      '',
    ].join('\n')

    expect(parseVltFind(stdout)).toEqual(['openrouter', 'serve-token', 'spaced name'])
  })

  it('returns an empty list for an empty table', () => {
    expect(parseVltFind('ID  NAME  LABELS\n')).toEqual([])
  })
})
