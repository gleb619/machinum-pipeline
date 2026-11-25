import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GRAPH_SPLIT,
  DEFAULT_GRAPH_VISIBLE,
  DEFAULT_SIDEBAR,
  DEFAULT_SPLIT,
  GRAPH_VISIBLE_STORAGE_KEY,
  SIDEBAR_STORAGE_KEY,
  SPLIT_STORAGE_KEY,
  clampSplit,
  loadGraphVisible,
  loadSidebar,
  loadSplit,
  saveGraphVisible,
  saveSidebar,
  saveSplit,
} from './persist'

function memoryStorage(): {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
} {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

describe('shell persistence', () => {
  it('defaults to the expanded sidebar, the default split and a hidden flow panel', () => {
    expect(loadSidebar(memoryStorage())).toEqual(DEFAULT_SIDEBAR)
    expect(loadSplit(memoryStorage())).toBeNull()
    expect(DEFAULT_SPLIT).toBe(45)
    expect(DEFAULT_GRAPH_SPLIT).toBe(60)
    expect(loadGraphVisible(memoryStorage())).toBe(DEFAULT_GRAPH_VISIBLE)
    expect(DEFAULT_GRAPH_VISIBLE).toBe(false)
  })

  it('round-trips the flow-panel visibility under mt-graph-visible', () => {
    const storage = memoryStorage()
    saveGraphVisible(true, storage)
    expect(storage.getItem(GRAPH_VISIBLE_STORAGE_KEY)).toBe('true')
    expect(loadGraphVisible(storage)).toBe(true)
    saveGraphVisible(false, storage)
    expect(loadGraphVisible(storage)).toBe(false)
  })

  it('treats any non-true flow-panel value as hidden', () => {
    const storage = memoryStorage()
    storage.setItem(GRAPH_VISIBLE_STORAGE_KEY, 'yes')
    expect(loadGraphVisible(storage)).toBe(false)
  })

  it('round-trips the sidebar state under mt-sidebar', () => {
    const storage = memoryStorage()
    saveSidebar({ collapsed: true, panel: 'runs' }, storage)
    expect(storage.getItem(SIDEBAR_STORAGE_KEY)).toBe('{"collapsed":true,"panel":"runs"}')
    expect(loadSidebar(storage)).toEqual({ collapsed: true, panel: 'runs' })
  })

  it('drops a corrupt or unknown sidebar payload', () => {
    const storage = memoryStorage()
    storage.setItem(SIDEBAR_STORAGE_KEY, 'not json')
    expect(loadSidebar(storage)).toEqual(DEFAULT_SIDEBAR)

    storage.setItem(SIDEBAR_STORAGE_KEY, '{"collapsed":"yes","panel":"nope"}')
    expect(loadSidebar(storage)).toEqual(DEFAULT_SIDEBAR)
  })

  it('round-trips the splitter size under mt-split and clamps it to 25..75', () => {
    const storage = memoryStorage()
    saveSplit(60, storage)
    expect(storage.getItem(SPLIT_STORAGE_KEY)).toBe('60')
    expect(loadSplit(storage)).toBe(60)

    saveSplit(10, storage)
    expect(loadSplit(storage)).toBe(25)
    saveSplit(90, storage)
    expect(loadSplit(storage)).toBe(75)
  })

  it('ignores a non-numeric split', () => {
    const storage = memoryStorage()
    storage.setItem(SPLIT_STORAGE_KEY, 'wide')
    expect(loadSplit(storage)).toBeNull()
    expect(clampSplit(Number.NaN)).toBe(DEFAULT_SPLIT)
  })

  it('survives denied storage', () => {
    const denied = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    expect(loadSidebar(denied)).toEqual(DEFAULT_SIDEBAR)
    expect(loadSplit(denied)).toBeNull()
    expect(loadGraphVisible(denied)).toBe(false)
    expect(() => saveSidebar(DEFAULT_SIDEBAR, denied)).not.toThrow()
    expect(() => saveSplit(50, denied)).not.toThrow()
    expect(() => saveGraphVisible(true, denied)).not.toThrow()
  })
})
