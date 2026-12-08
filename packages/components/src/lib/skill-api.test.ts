import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isOffline, resetOnlineState } from './online'
import { SKILL_SURFACE_TIMEOUT_MESSAGE, type SkillSurface, fetchSkillSurface } from './skill-api'

function surface(overrides: Partial<SkillSurface> = {}): SkillSurface {
  return {
    schemaVersion: 1,
    source: 'docs/SKILL.md',
    sourceKind: 'doc',
    available: true,
    version: '1.58.0',
    text: '# mt',
    hash: 'a'.repeat(64),
    bytes: 2048,
    drift: { status: 'ok', detail: 'in sync' },
    installTargets: [],
    ...overrides,
  }
}

function stubFetch(response: unknown, init: { ok?: boolean; status?: number } = {}) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => response,
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  resetOnlineState()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetOnlineState()
})

describe('fetchSkillSurface', () => {
  it('reads the surface through apiFetch with a 10 s timeout', async () => {
    const fetchMock = stubFetch(surface())

    await expect(fetchSkillSurface()).resolves.toEqual(surface())
    expect(fetchMock).toHaveBeenCalledWith('/api/skill', { signal: expect.any(AbortSignal) })
  })

  it('marks the API down when the network fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(fetchSkillSurface()).rejects.toThrow('Failed to fetch')
    expect(isOffline.value).toBe(true)
  })

  it('reports a timeout instead of hanging', async () => {
    const timeout = Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeout))

    await expect(fetchSkillSurface()).rejects.toThrow(SKILL_SURFACE_TIMEOUT_MESSAGE)
  })

  it('keeps the HTTP status as the error text', async () => {
    stubFetch(null, { ok: false, status: 503 })

    await expect(fetchSkillSurface()).rejects.toThrow('HTTP 503')
  })

  it('rejects a payload with an unknown schema version', async () => {
    stubFetch({ ...surface(), schemaVersion: 7 })

    await expect(fetchSkillSurface()).rejects.toThrow('Unsupported skill schema version: 7')
  })
})
