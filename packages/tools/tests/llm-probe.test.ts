import type { ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import {
  listModelIds,
  probeCandidate,
  probeLlmConfig,
  redactProbeText,
} from '../src/core/llm-probe.js'

const ctx = {
  run: { global: { env: {}, settings: {}, project: { root: '/tmp' } } },
} as unknown as ToolContext

function response(body: string, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body) as unknown,
  } as Response
}

describe('redactProbeText', () => {
  it('removes bearer tokens, key-shaped ids and long opaque tokens', () => {
    const text = 'Authorization: Bearer abc123 sk-ABCDEFGH12345678 0123456789abcdef0123456789abcdef'
    const redacted = redactProbeText(text)
    expect(redacted).not.toContain('abc123')
    expect(redacted).not.toContain('sk-ABCDEFGH')
    expect(redacted).not.toContain('0123456789abcdef')
    expect(redacted).toContain('***')
  })

  it('keeps only the first line and caps the length', () => {
    const redacted = redactProbeText(`first line\nsecond line ${'x'.repeat(300)}`)
    expect(redacted).toBe('first line')
    expect(redactProbeText('long message '.repeat(60))).toHaveLength(160)
  })
})

describe('probeLlmConfig', () => {
  it('uses the provider chat path: the router proxy serves /api/chat/completions', async () => {
    const urls: string[] = []
    const result = await probeLlmConfig(
      ctx,
      { provider: 'router', model: 'm:free', baseUrl: 'http://router' },
      {
        fetch: async (input) => {
          urls.push(String(input))
          return response('{"choices":[{"message":{"content":"pong"}}]}')
        },
      },
    )
    expect(result.ok).toBe(true)
    expect(urls).toEqual(['http://router/api/chat/completions'])
  })

  it('keeps the OpenAI-compatible path for non-router providers', async () => {
    const urls: string[] = []
    await probeLlmConfig(
      ctx,
      { provider: 'openai', model: 'm', baseUrl: 'http://openai' },
      {
        fetch: async (input) => {
          urls.push(String(input))
          return response('{"choices":[{"message":{"content":"pong"}}]}')
        },
      },
    )
    expect(urls).toEqual(['http://openai/chat/completions'])
  })

  it('forwards the resolved reasoning effort so a thinking model is not probed blind', async () => {
    let body: Record<string, unknown> = {}
    const result = await probeLlmConfig(
      ctx,
      { provider: 'ollama', model: 'm', baseUrl: 'http://gpu/v1', reasoningEffort: 'none' },
      {
        fetch: async (_input, init) => {
          body = JSON.parse(String(init?.body)) as Record<string, unknown>
          return response('{"choices":[{"message":{"content":"pong"}}]}')
        },
      },
    )
    expect(result.ok).toBe(true)
    expect(body.reasoning_effort).toBe('none')
  })

  it('redacts a credential echoed in an HTTP error body', async () => {
    const secret = 'sk-live-ABCDEFGHIJKLMNOP'
    const result = await probeLlmConfig(
      ctx,
      { provider: 'router', model: 'm:free', baseUrl: 'http://router' },
      {
        fetch: async () => response(`{"error":"invalid key ${secret}"}`, 401),
      },
    )
    expect(result.ok).toBe(false)
    expect(result.status).toBe(401)
    expect(result.reason).toContain('HTTP 401')
    expect(result.reason).not.toContain(secret)
  })

  it('reports empty content separately from reasoning-only output', async () => {
    const result = await probeLlmConfig(
      ctx,
      { provider: 'router', model: 'm:free', baseUrl: 'http://router' },
      {
        fetch: async () => response('{"choices":[{"message":{"reasoning":"thinking"}}]}'),
      },
    )
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('content empty, reasoning only')
    expect(result.reasoningChars).toBe('thinking'.length)
  })

  it('never throws on a failed fetch', async () => {
    const result = await probeLlmConfig(
      ctx,
      { provider: 'router', model: 'm:free', baseUrl: 'http://router' },
      {
        fetch: async () => {
          throw new TypeError('fetch failed (ECONNREFUSED)')
        },
      },
    )
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('ECONNREFUSED')
  })
})

describe('probeCandidate', () => {
  it('reports an unreachable ollama server without a completion call', async () => {
    const result = await probeCandidate(
      ctx,
      { id: 'ollama/x', provider: 'ollama', model: 'x', baseUrl: 'http://gpu:11434/v1' },
      {
        fetch: async () => {
          throw new TypeError('fetch failed (ECONNREFUSED)')
        },
      },
    )
    expect(result.reachable).toBe(false)
    expect(result.result.ok).toBe(false)
    expect(result.result.reason).toContain('ECONNREFUSED')
  })
})

describe('listModelIds', () => {
  it('keeps only non-empty string ids', async () => {
    const ids = await listModelIds('http://router/api/models', undefined, {
      fetch: async () => response('{"data":[{"id":"a"},{"id":""},{"id":3},{}]}'),
    })
    expect(ids).toEqual(['a'])
  })
})
