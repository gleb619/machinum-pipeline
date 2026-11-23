import { resolveFilter } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://non-empty', () => {
  it('keeps values that carry data', () => {
    for (const item of ['a', ' a ', ['x'], 0, false, 42, {}]) {
      expect(keeps('filter://non-empty', item), `non-empty should keep ${String(item)}`).toBe(true)
    }
  })

  it('drops null, undefined, blank strings and empty arrays', () => {
    for (const item of [null, undefined, '', '   ', '\n\t', []]) {
      expect(keeps('filter://non-empty', item), `non-empty should drop ${String(item)}`).toBe(false)
    }
  })

  it('takes no params', () => {
    expect(() => resolveFilter('filter://non-empty/x')).toThrow(/takes no path parameters/)
    expect(() => resolveFilter('filter://non-empty?x=1')).toThrow(/takes no query options/)
  })
})
