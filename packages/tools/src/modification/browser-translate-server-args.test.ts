import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { makeEngine, withCleanTokenEnv } from '../../tests/helpers/browser-translate-server.js'
import {
  parseBrowserTranslateServerArgs,
  startBrowserTranslateServer,
} from './browser-translate-server.js'

describe('parseBrowserTranslateServerArgs', () => {
  it('parses defaults and flags', async () => {
    await withCleanTokenEnv(() => {
      const defaults = parseBrowserTranslateServerArgs([])
      expect(defaults).toMatchObject({
        host: '127.0.0.1',
        port: 8787,
        headless: true,
        concurrency: 4,
        queueLimit: 32,
        cacheEntries: 1000,
        cacheMaxBytes: 64 * 1024 * 1024,
        help: false,
        version: false,
      })

      const parsed = parseBrowserTranslateServerArgs([
        '--host',
        '0.0.0.0',
        '--port=9999',
        '--token',
        'secret',
        '--chrome-path',
        '/tmp/chrome',
        '--headed',
        '--concurrency',
        '2',
        '--queue-limit=0',
        '--cache-entries',
        '7',
        '--cache-max-bytes=123',
      ])
      expect(parsed).toMatchObject({
        host: '0.0.0.0',
        port: 9999,
        token: 'secret',
        chromePath: '/tmp/chrome',
        headless: false,
        concurrency: 2,
        queueLimit: 0,
        cacheEntries: 7,
        cacheMaxBytes: 123,
      })
    })
  })

  it('reads the token from --token-file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mt-browser-translate-'))
    try {
      const file = join(dir, 'token')
      await writeFile(file, 'file-secret\n', 'utf8')
      await withCleanTokenEnv(() => {
        const parsed = parseBrowserTranslateServerArgs(['--token-file', file])
        expect(parsed.token).toBe('file-secret')
        expect(parsed.tokenFile).toBe(file)
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects invalid ports and unknown flags', () => {
    expect(() => parseBrowserTranslateServerArgs(['--port', 'abc'])).toThrow(/--port/)
    expect(() => parseBrowserTranslateServerArgs(['--port', '70000'])).toThrow(/--port/)
    expect(() => parseBrowserTranslateServerArgs(['--bogus'])).toThrow(/Unknown option/)
  })
})

describe('bind guard', () => {
  it('refuses non-loopback hosts without a token', async () => {
    await withCleanTokenEnv(async () => {
      const engine = makeEngine(() => 'never')
      await expect(
        startBrowserTranslateServer({ host: '0.0.0.0', port: 0, engine }),
      ).rejects.toThrow(/without a token/)
    })
  })
})
