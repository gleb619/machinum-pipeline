import { afterEach, describe, expect, it, vi } from 'vitest'
import { type InfoDocument, fetchInfo } from './info-api'

const document: InfoDocument = {
  schemaVersion: 1,
  project: {
    name: 'demo',
    root: '/tmp/demo',
    configPath: '/tmp/demo/mt.json',
    configExists: true,
    imports: [],
  },
  config: {},
  state: {
    root: '/tmp/demo/.mt',
    exists: true,
    totalBytes: 1,
    totalMb: 0,
    entries: [],
    runs: { total: 0, byState: {}, latest: null },
    runList: [],
  },
  secrets: {
    envFile: '.env',
    envFilePresent: false,
    vaultFile: '/tmp/demo/.mt/vault.json',
    vaultPresent: false,
    masterKey: 'default',
  },
  runtime: { node: 'v22', platform: 'linux', arch: 'x64' },
  warnings: [],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchInfo', () => {
  it('loads the info document from /api/info', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => document })
    vi.stubGlobal('fetch', fetchMock)

    const info = await fetchInfo()
    expect(fetchMock).toHaveBeenCalledWith('/api/info')
    expect(info.project.name).toBe('demo')
  })

  it('surfaces the server error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ error: 'invalid config' }),
      }),
    )
    await expect(fetchInfo()).rejects.toThrow('invalid config')
  })
})
