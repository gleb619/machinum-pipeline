import { describe, expect, it } from 'vitest'

import {
  type HealthResult,
  type TranslateResult,
  deferred,
  makeEngine,
  postTranslate,
  readJson,
  start,
  waitFor,
} from '../../tests/helpers/browser-translate-server.js'

describe('browser-translate server', () => {
  it('caches by source, target, and text; cache:false bypasses lookup but stores', async () => {
    const engine = makeEngine(({ text }) => `translated:${text}`)
    const server = await start(engine)
    try {
      const body = { text: 'Hello', sourceLang: 'en', targetLang: 'es' }

      const first = await postTranslate(server, body)
      const firstResult = await readJson<TranslateResult>(first)
      expect(firstResult.cached).toBe(false)
      expect(engine.calls).toHaveLength(1)

      const second = await postTranslate(server, body)
      const secondResult = await readJson<TranslateResult>(second)
      expect(secondResult.cached).toBe(true)
      expect(secondResult.translatedText).toBe('translated:Hello')
      expect(engine.calls).toHaveLength(1)

      const bypass = await postTranslate(server, { ...body, cache: false })
      const bypassResult = await readJson<TranslateResult>(bypass)
      expect(bypassResult.cached).toBe(false)
      expect(engine.calls).toHaveLength(2)

      const storedAgain = await postTranslate(server, body)
      const storedAgainResult = await readJson<TranslateResult>(storedAgain)
      expect(storedAgainResult.cached).toBe(true)
      expect(engine.calls).toHaveLength(2)

      const health = await readJson<HealthResult>(await fetch(`${server.url}/health`))
      expect(health.cache.entries).toBe(1)
      expect(health.cache.bytes).toBeGreaterThan(0)
      expect(health.cache.hits).toBe(2)
      expect(health.cache.misses).toBe(2)
      expect(health.active).toBe(0)
      expect(health.queued).toBe(0)
    } finally {
      await server.close()
    }
  })

  it('does not cache empty translations', async () => {
    let calls = 0
    const engine = makeEngine(() => {
      calls++
      return calls === 1 ? '' : 'hola'
    })
    const server = await start(engine)
    try {
      const body = { text: 'Hello', targetLang: 'es' }

      const first = await postTranslate(server, body)
      expect(first.status).toBe(502)
      expect(await first.text()).toContain('Translation returned empty text')

      const second = await postTranslate(server, body)
      expect(second.status).toBe(200)
      const result = await readJson<TranslateResult>(second)
      expect(result.translatedText).toBe('hola')
      expect(result.cached).toBe(false)
      expect(calls).toBe(2)

      const health = await readJson<HealthResult>(await fetch(`${server.url}/health`))
      expect(health.cache.entries).toBe(1)
    } finally {
      await server.close()
    }
  })

  it('evicts by cache byte size', async () => {
    const value = 'x'.repeat(50)
    const engine = makeEngine(() => value)
    const server = await start(engine, { cacheEntries: 10, cacheMaxBytes: 100 })
    try {
      const first = await postTranslate(server, { text: 'first', targetLang: 'es' })
      expect(first.status).toBe(200)

      const second = await postTranslate(server, { text: 'second', targetLang: 'es' })
      expect(second.status).toBe(200)

      const health = await readJson<HealthResult>(await fetch(`${server.url}/health`))
      expect(health.cache.entries).toBe(1)
      expect(health.cache.bytes).toBeLessThanOrEqual(100)

      await postTranslate(server, { text: 'first', targetLang: 'es' })
      expect(engine.calls).toHaveLength(3)
    } finally {
      await server.close()
    }
  })

  it('skips caching a single entry larger than the byte cap', async () => {
    const engine = makeEngine(() => 'x'.repeat(50))
    const server = await start(engine, { cacheMaxBytes: 20 })
    try {
      const body = { text: 'Hello', targetLang: 'es' }
      expect((await postTranslate(server, body)).status).toBe(200)
      expect((await postTranslate(server, body)).status).toBe(200)
      expect(engine.calls).toHaveLength(2)

      const health = await readJson<HealthResult>(await fetch(`${server.url}/health`))
      expect(health.cache).toMatchObject({ entries: 0, bytes: 0 })
    } finally {
      await server.close()
    }
  })

  it('does not collide cache keys when language fields contain NUL', async () => {
    const engine = makeEngine(({ sourceLang, targetLang, text }) => {
      return `${sourceLang}|${targetLang}|${text}`
    })
    const server = await start(engine)
    try {
      const first = await postTranslate(server, {
        text: 'same',
        sourceLang: 'a\0b',
        targetLang: 'c',
      })
      const second = await postTranslate(server, {
        text: 'same',
        sourceLang: 'a',
        targetLang: 'b\0c',
      })

      expect((await readJson<TranslateResult>(first)).translatedText).toBe('a\0b|c|same')
      expect((await readJson<TranslateResult>(second)).translatedText).toBe('a|b\0c|same')
      expect(engine.calls).toHaveLength(2)
    } finally {
      await server.close()
    }
  })

  it('bounds concurrency and returns 429 when the queue is full', async () => {
    const gates = [deferred<string>(), deferred<string>()]
    const started = [deferred<void>(), deferred<void>()]
    let call = 0
    const engine = makeEngine(async () => {
      const index = call
      call++
      const gate = gates[index]
      const start = started[index]
      if (!gate || !start) throw new Error('unexpected engine call')
      start.resolve(undefined)
      return gate.promise
    })
    const server = await start(engine, { concurrency: 1, queueLimit: 1 })
    let first: Promise<Response> | undefined
    let second: Promise<Response> | undefined
    try {
      first = postTranslate(server, { text: 'one', targetLang: 'es' })
      await started[0]?.promise

      second = postTranslate(server, { text: 'two', targetLang: 'es' })
      await waitFor(() => server.stats.queued === 1)

      const third = await postTranslate(server, { text: 'three', targetLang: 'es' })
      expect(third.status).toBe(429)
      expect(third.headers.get('retry-after')).toBe('1')

      gates[0]?.resolve('uno')
      await started[1]?.promise
      gates[1]?.resolve('dos')

      const responses = await Promise.all([first, second])
      expect(responses.map((response) => response.status)).toEqual([200, 200])
      expect((await readJson<TranslateResult>(responses[0] as Response)).translatedText).toBe('uno')
      expect((await readJson<TranslateResult>(responses[1] as Response)).translatedText).toBe('dos')
      expect(server.stats.active).toBe(0)
      expect(server.stats.queued).toBe(0)
    } finally {
      gates[0]?.resolve('cleanup')
      gates[1]?.resolve('cleanup')
      await Promise.allSettled([first, second].filter((item) => item !== undefined))
      await server.close()
    }
  })

  it('maps engine errors to 502 and timeouts to 504', async () => {
    const engine = makeEngine(({ text }) => {
      if (text === 'timeout') {
        const error = new Error('slow translation')
        error.name = 'TimeoutError'
        throw error
      }
      throw new Error('engine boom')
    })
    const server = await start(engine)
    try {
      const failed = await postTranslate(server, { text: 'fail', targetLang: 'es' })
      expect(failed.status).toBe(502)
      expect(await failed.text()).toContain('engine boom')

      const timedOut = await postTranslate(server, { text: 'timeout', targetLang: 'es' })
      expect(timedOut.status).toBe(504)
      expect(await timedOut.text()).toContain('slow translation')
    } finally {
      await server.close()
    }
  })

  it('close waits for in-flight work and leaves an injected engine open', async () => {
    const gate = deferred<string>()
    const started = deferred<void>()
    const engine = makeEngine(() => {
      started.resolve(undefined)
      return gate.promise
    })
    const server = await start(engine)
    let request: Promise<Response> | undefined
    try {
      request = postTranslate(server, { text: 'slow', targetLang: 'es' })
      await started.promise

      const closing = server.close()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(engine.closeCount).toBe(0)

      gate.resolve('listo')
      const response = await request
      expect(response.status).toBe(200)
      await closing
      expect(engine.closeCount).toBe(0)
    } finally {
      gate.resolve('cleanup')
      if (request) await Promise.allSettled([request])
      await server.close()
    }
  })
})
