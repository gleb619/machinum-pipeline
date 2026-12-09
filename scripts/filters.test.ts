import { describe, expect, it } from 'vitest'
import { assertUniqueFilterIds } from './filters'

describe('assertUniqueFilterIds', () => {
  it('accepts distinct FT ids', () => {
    expect(() =>
      assertUniqueFilterIds([
        { id: 'FT001', label: 'odd' },
        { id: 'FT018', label: 'series-filter' },
      ]),
    ).not.toThrow()
  })

  it('rejects a duplicated FT id with both labels', () => {
    expect(() =>
      assertUniqueFilterIds([
        { id: 'FT001', label: 'odd' },
        { id: 'FT001', label: 'even' },
      ]),
    ).toThrow("duplicate FT id FT001: 'odd' and 'even'")
  })
})
