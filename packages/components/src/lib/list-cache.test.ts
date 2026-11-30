import { afterEach, describe, expect, it } from 'vitest'
import { readListCache, writeListCache } from './list-cache'

afterEach(() => {
  localStorage.clear()
})

describe('list cache', () => {
  it('round-trips a list with a write timestamp', () => {
    writeListCache('pipelines', [{ declared: 'a' }])

    const cached = readListCache<Array<{ declared: string }>>('pipelines')
    expect(cached?.data).toEqual([{ declared: 'a' }])
    expect(Number.isNaN(Date.parse(cached?.at ?? ''))).toBe(false)
  })

  it('returns null for a missing or corrupt entry', () => {
    expect(readListCache('pipelines')).toBeNull()

    localStorage.setItem('mt-list-cache:pipelines', 'not json')
    expect(readListCache('pipelines')).toBeNull()

    localStorage.setItem('mt-list-cache:pipelines', JSON.stringify({ data: [] }))
    expect(readListCache('pipelines')).toBeNull()
  })

  it('keeps keys independent', () => {
    writeListCache('pipelines', [1])
    expect(readListCache('runs')).toBeNull()
  })
})
