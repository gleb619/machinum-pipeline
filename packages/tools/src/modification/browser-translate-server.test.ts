import type { Socket } from 'node:net'
import { describe, expect, it } from 'vitest'

import {
  type HealthResult,
  type TranslateResult,
  makeEngine,
  postTranslate,
  rawPost,
  readJson,
  start,
  startPartialUpload,
} from '../../tests/helpers/browser-translate-server.js'

describe('browser-translate server', () => {
  it('serves health without auth', async () => {
    const engine = makeEngine(({ text }) => `translated:${text}`)
    const server = await start(engine, { token: 'secret' })
    try {
      const response = await fetch(`${server.url}/health`)
      expect(response.status).toBe(200)
      const health = await readJson<HealthResult>(response)
      expect(health).toMatchObject({
        status: 'ok',
        engine: 'google-endpoint',
        cache: { entries: 0, bytes: 0, hits: 0, misses: 0 },
        active: 0,
        queued: 0,
      })
    } finally {
      await server.close()
    }
  })

  it('requires the bearer token when configured', async () => {
    const engine = makeEngine(({ text }) => `translated:${text}`)
    const server = await start(engine, { token: 'secret' })
    try {
      const body = { text: 'Hello', targetLang: 'es' }

      const missing = await postTranslate(server, body)
      expect(missing.status).toBe(401)
      expect(missing.headers.get('www-authenticate')).toBe('Bearer')

      const wrong = await postTranslate(server, body, 'wrong')
      expect(wrong.status).toBe(401)

      const accepted = await postTranslate(server, body, 'secret')
      expect(accepted.status).toBe(200)
      const result = await readJson<TranslateResult>(accepted)
      expect(result.translatedText).toBe('translated:Hello')
      expect(result.cached).toBe(false)
      expect(engine.calls).toHaveLength(1)
    } finally {
      await server.close()
    }
  })

  it('translates without auth when no token is configured', async () => {
    const engine = makeEngine(({ text, sourceLang, targetLang }) => {
      return `${sourceLang}:${targetLang}:${text}`
    })
    const server = await start(engine)
    try {
      const response = await postTranslate(server, {
        text: 'Hello',
        sourceLang: 'en',
        targetLang: 'de',
      })
      expect(response.status).toBe(200)
      const result = await readJson<TranslateResult>(response)
      expect(result.translatedText).toBe('en:de:Hello')
      expect(engine.calls).toEqual([{ text: 'Hello', sourceLang: 'en', targetLang: 'de' }])
    } finally {
      await server.close()
    }
  })

  it('rejects invalid JSON and invalid bodies with 400', async () => {
    const engine = makeEngine(() => 'never')
    const server = await start(engine)
    try {
      const malformed = await fetch(`${server.url}/translate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{',
      })
      expect(malformed.status).toBe(400)

      const missingText = await postTranslate(server, { targetLang: 'es' })
      expect(missingText.status).toBe(400)

      const missingTarget = await postTranslate(server, { text: 'Hello' })
      expect(missingTarget.status).toBe(400)

      const badCache = await postTranslate(server, {
        text: 'Hello',
        targetLang: 'es',
        cache: 'yes',
      })
      expect(badCache.status).toBe(400)
      expect(engine.calls).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('rejects bodies over 10 MiB with 413', async () => {
    const engine = makeEngine(() => 'never')
    const server = await start(engine)
    try {
      const response = await postTranslate(server, {
        text: 'x'.repeat(10 * 1024 * 1024),
        targetLang: 'es',
      })
      expect(response.status).toBe(413)
      expect(engine.calls).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('rejects an oversized Content-Length before reading the body', async () => {
    const engine = makeEngine(() => 'never')
    const server = await start(engine)
    try {
      const response = await rawPost(`${server.url}/translate`, {
        'Content-Type': 'application/json',
        'Content-Length': String(10 * 1024 * 1024 + 1),
      })

      expect(response.status).toBe(413)
      expect(response.raw.toLowerCase()).toContain('connection: close')
      expect(engine.calls).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('bounds concurrent uploads and returns 429 past the bound', async () => {
    const engine = makeEngine(() => 'never')
    const server = await start(engine, { concurrency: 1, queueLimit: 0 })
    let held: Socket | undefined
    try {
      held = await startPartialUpload(`${server.url}/translate`, 100)
      await new Promise((resolve) => setTimeout(resolve, 50))

      const body = JSON.stringify({ text: 'second', targetLang: 'es' })
      const response = await rawPost(
        `${server.url}/translate`,
        {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(body)),
        },
        body,
      )

      expect(response.status).toBe(429)
      expect(response.raw.toLowerCase()).toContain('retry-after: 1')
      expect(engine.calls).toHaveLength(0)
    } finally {
      held?.destroy()
      await server.close()
    }
  })
})
