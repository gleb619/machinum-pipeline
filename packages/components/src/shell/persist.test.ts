import { describe, expect, it } from 'vitest'
import {
  GRAPH_VISIBLE_STORAGE_KEY,
  LEGACY_UI_STORAGE_KEYS,
  SIDEBAR_STORAGE_KEY,
  SPLIT_STORAGE_KEY,
  takeLegacyUiSettings,
} from './persist'

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    has: (key: string) => map.has(key),
  }
}

describe('legacy shell settings migration', () => {
  it('lists the three pre-mt-ui-settings keys', () => {
    expect(LEGACY_UI_STORAGE_KEYS).toEqual([
      SIDEBAR_STORAGE_KEY,
      SPLIT_STORAGE_KEY,
      GRAPH_VISIBLE_STORAGE_KEY,
    ])
  })

  it('returns null when no legacy key is present', () => {
    expect(takeLegacyUiSettings(memoryStorage())).toBeNull()
  })

  it('reads the values and removes every old key', () => {
    const storage = memoryStorage({
      [SIDEBAR_STORAGE_KEY]: JSON.stringify({ collapsed: true, panel: 'runs' }),
      [SPLIT_STORAGE_KEY]: '35',
      [GRAPH_VISIBLE_STORAGE_KEY]: 'true',
    })

    expect(takeLegacyUiSettings(storage)).toEqual({
      sidebar: { collapsed: true, panel: 'runs' },
      split: 35,
      graphVisible: true,
    })
    for (const key of LEGACY_UI_STORAGE_KEYS) expect(storage.has(key)).toBe(false)
  })

  it('drops a corrupt sidebar and a non-numeric split without throwing', () => {
    const storage = memoryStorage({
      [SIDEBAR_STORAGE_KEY]: 'not json',
      [SPLIT_STORAGE_KEY]: 'wide',
    })

    expect(takeLegacyUiSettings(storage)).toEqual({ split: Number.NaN })
  })

  it('treats every non-true flow-panel value as hidden', () => {
    expect(takeLegacyUiSettings(memoryStorage({ [GRAPH_VISIBLE_STORAGE_KEY]: 'yes' }))).toEqual({
      graphVisible: false,
    })
  })

  it('survives denied storage', () => {
    const denied = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    }
    expect(takeLegacyUiSettings(denied)).toBeNull()
  })
})
