import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  EDITOR_TYPINGS_ENDPOINT,
  EDITOR_TYPINGS_STORAGE_KEY,
  editorTypingUri,
  fetchEditorTypings,
  isEditorTypingsPayload,
  readCachedEditorTypings,
  writeCachedEditorTypings,
} from './editor-typings-api'

const payload = {
  version: 'abc123',
  files: [
    { path: 'node_modules/@mt/core/dist/index.d.ts', content: 'export declare const x: 1' },
    { path: 'node_modules/@mt/tools/dist/index.d.ts', content: 'export * from "@mt/core"' },
  ],
  compilerOptions: { strict: true },
}

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    raw: map,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('editor typings payload validation', () => {
  it('accepts the API shape and rejects anything the editor cannot register', () => {
    expect(isEditorTypingsPayload(payload)).toBe(true)
    expect(isEditorTypingsPayload({ version: '', files: payload.files })).toBe(false)
    expect(isEditorTypingsPayload({ version: 'v', files: [] })).toBe(false)
    expect(
      isEditorTypingsPayload({ version: 'v', files: [{ path: '/abs.d.ts', content: '' }] }),
    ).toBe(false)
    expect(isEditorTypingsPayload({ version: 'v', files: [{ path: 'a.d.ts' }] })).toBe(false)
    expect(isEditorTypingsPayload(null)).toBe(false)
  })

  it('builds file:/// URLs for the TS worker', () => {
    expect(editorTypingUri('node_modules/@mt/core/dist/index.d.ts')).toBe(
      'file:///node_modules/@mt/core/dist/index.d.ts',
    )
    expect(editorTypingUri('/node_modules/x.d.ts')).toBe('file:///node_modules/x.d.ts')
  })
})

describe('editor typings cache', () => {
  it('round-trips a payload and ignores unreadable entries', () => {
    const storage = memoryStorage()
    expect(readCachedEditorTypings(storage)).toBeNull()
    expect(writeCachedEditorTypings(payload, storage)).toBe(true)
    expect(storage.raw.get(EDITOR_TYPINGS_STORAGE_KEY)).toBeTruthy()
    expect(readCachedEditorTypings(storage)).toEqual(payload)

    storage.raw.set(EDITOR_TYPINGS_STORAGE_KEY, '{not json')
    expect(readCachedEditorTypings(storage)).toBeNull()
    storage.raw.set(EDITOR_TYPINGS_STORAGE_KEY, JSON.stringify({ version: 'v' }))
    expect(readCachedEditorTypings(storage)).toBeNull()
  })

  it('survives a full or unavailable store', () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(writeCachedEditorTypings(payload, storage)).toBe(false)
    expect(readCachedEditorTypings(null)).toBeNull()
    expect(writeCachedEditorTypings(payload, null)).toBe(false)
  })
})

describe('fetchEditorTypings', () => {
  it('fetches once, validates and caches the payload', async () => {
    const storage = memoryStorage()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => payload,
    })
    const result = await fetchEditorTypings({ fetchImpl: fetchMock, storage })
    expect(result).toEqual(payload)
    expect(fetchMock).toHaveBeenCalledWith(
      EDITOR_TYPINGS_ENDPOINT,
      expect.objectContaining({ headers: { accept: 'application/json' } }),
    )
    expect(readCachedEditorTypings(storage)).toEqual(payload)
  })

  it('returns null instead of throwing on HTTP, JSON or network failures', async () => {
    expect(
      await fetchEditorTypings({
        fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }),
        storage: null,
      }),
    ).toBeNull()
    expect(
      await fetchEditorTypings({
        fetchImpl: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ files: [] }) }),
        storage: null,
      }),
    ).toBeNull()
    expect(
      await fetchEditorTypings({
        fetchImpl: vi.fn().mockRejectedValue(new Error('offline')),
        storage: null,
      }),
    ).toBeNull()
  })
})
