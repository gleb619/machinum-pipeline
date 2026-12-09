import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExchange } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockLlmCall } from '../src/core/llm-gate.js'
import { pickLlmTool, resetQuotaPreflight } from '../src/core/llm-picker.js'
import {
  type KeyQuota,
  LlmQuotaShortfallError,
  QUOTA_GUARD_ENV,
  checkOpenrouterQuota,
  expectedRequestsFromEnv,
  fetchKeyQuota,
  parseKeyQuota,
  planQuota,
  quotaGuardEnabled,
} from '../src/core/openrouter-quota.js'

const ctx = contextWith({
  OPENROUTER_API_KEY: 'sk-or-test',
  OPENROUTER_API_KEYS: '',
  MT_LLM_API_KEY: '',
})

function contextWith(env: Record<string, string | undefined>): ToolContext {
  return { run: { global: { env } } } as unknown as ToolContext
}

function configFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-openrouter-quota-'))
  const path = join(dir, 'mt.json')
  writeFileSync(path, JSON.stringify({ settings: {} }), 'utf-8')
  return path
}

function keyResponse(remaining: number | undefined, used = 100, limit = 1000): Response {
  return new Response(
    JSON.stringify({
      data: {
        label: 'sk-or-test',
        is_free_tier: true,
        free_model_daily_requests: remaining === undefined ? undefined : { used, limit, remaining },
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

function fetchReturning(...responses: Response[]): typeof fetch {
  let index = 0
  return (async () =>
    responses[Math.min(index++, responses.length - 1)] as Response) as typeof fetch
}

describe('parseKeyQuota', () => {
  it('reads the free-model daily request budget from data', () => {
    expect(
      parseKeyQuota({
        data: {
          label: 'primary',
          is_free_tier: true,
          free_model_daily_requests: { used: 992, limit: 1000, remaining: 8 },
        },
      }),
    ).toEqual({
      label: 'primary',
      isFreeTier: true,
      usedRequests: 992,
      limitRequests: 1000,
      remainingRequests: 8,
    })
  })

  it('derives the remaining requests when the endpoint reports only used + limit', () => {
    expect(
      parseKeyQuota({
        data: { free_model_daily_requests: { used: 995, limit: 1000 } },
      }).remainingRequests,
    ).toBe(5)
  })

  it('accepts a flat payload and leaves the quota unknown without the request block', () => {
    expect(parseKeyQuota({ is_free_tier: false }).remainingRequests).toBeUndefined()
    expect(parseKeyQuota({ data: { free_model_daily_requests: { used: 1 } } })).toMatchObject({
      usedRequests: 1,
    })
  })

  it('clamps an over-limit remaining request count to zero', () => {
    expect(
      parseKeyQuota({
        data: { free_model_daily_requests: { used: 1004, limit: 1000, remaining: -4 } },
      }).remainingRequests,
    ).toBe(0)
  })

  it('rejects a non-object payload', () => {
    expect(() => parseKeyQuota('nope')).toThrow(/not an object/)
  })
})

describe('planQuota', () => {
  const key = (remainingRequests: number | undefined): KeyQuota => ({ remainingRequests })

  it('is ok when one key covers the run', () => {
    expect(planQuota([key(1000)], 129)).toMatchObject({
      verdict: 'ok',
      expectedRequests: 129,
      remainingRequests: 1000,
      shortfall: 0,
    })
  })

  it('shards when only the pool total covers the run', () => {
    expect(planQuota([key(80), key(80)], 129)).toMatchObject({
      verdict: 'shard',
      remainingRequests: 160,
      shortfall: 0,
    })
  })

  it('refuses and names the shortfall when the pool total is short', () => {
    expect(planQuota([key(80), key(20)], 129)).toMatchObject({
      verdict: 'refuse',
      remainingRequests: 100,
      shortfall: 29,
    })
  })

  it('never invents a shortfall it cannot measure', () => {
    expect(planQuota([key(undefined)], 129)).toMatchObject({
      verdict: 'ok',
      remainingRequests: Number.POSITIVE_INFINITY,
    })
    expect(planQuota([], 129).verdict).toBe('ok')
    expect(planQuota([key(0)], 0).verdict).toBe('ok')
  })
})

describe('fetchKeyQuota', () => {
  it('calls GET <base>/key with the bearer key and parses the reply', async () => {
    const fetchImpl = vi.fn(async () => keyResponse(42))
    const quota = await fetchKeyQuota('sk-or-test', {
      apiUrl: 'https://openrouter.ai/api/v1/',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/key',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ authorization: 'Bearer sk-or-test' }),
      }),
    )
    expect(quota.remainingRequests).toBe(42)
  })

  it('fails loudly on an HTTP error without naming the key', async () => {
    const fetchImpl = (async () => new Response('denied', { status: 401 })) as typeof fetch
    const run = fetchKeyQuota('sk-secret-value', { fetchImpl })
    await expect(run).rejects.toThrow(/GET \/key returned 401/)
    await expect(run).rejects.not.toThrow(/sk-secret-value/)
  })
})

describe('checkOpenrouterQuota', () => {
  it('sums every key of the pool', async () => {
    const fetchImpl = fetchReturning(keyResponse(70), keyResponse(70))
    const plan = await checkOpenrouterQuota(['a', 'b'], 129, { fetchImpl })
    expect(plan).toMatchObject({ verdict: 'shard', remainingRequests: 140 })
    expect(plan.keys).toHaveLength(2)
  })

  it('counts an unreadable key as zero instead of aborting the pool', async () => {
    const fetchImpl: typeof fetch = async (_input, init) => {
      const headers = init?.headers as Record<string, string> | undefined
      return headers?.authorization === 'Bearer bad'
        ? new Response('denied', { status: 401 })
        : keyResponse(1000)
    }
    const plan = await checkOpenrouterQuota(['bad', 'good'], 129, { fetchImpl })
    expect(plan).toMatchObject({ verdict: 'ok', remainingRequests: 1000 })
    expect(plan.keys[0]).toMatchObject({
      remainingRequests: 0,
      error: expect.stringMatching(/401/),
    })
  })

  it('fails loudly only when every key is unreadable', async () => {
    const fetchImpl = (async () => new Response('denied', { status: 401 })) as typeof fetch
    await expect(checkOpenrouterQuota(['a', 'b'], 129, { fetchImpl })).rejects.toThrow(/401/)
  })
})

describe('quota env helpers', () => {
  it('is on by default and off only for a false-like flag', () => {
    expect(quotaGuardEnabled({})).toBe(true)
    expect(quotaGuardEnabled({ [QUOTA_GUARD_ENV]: '1' })).toBe(true)
    expect(quotaGuardEnabled({ [QUOTA_GUARD_ENV]: 'off' })).toBe(false)
  })

  it('reads the expected request count, falling back to the smallest pre-flight', () => {
    expect(expectedRequestsFromEnv({ MT_QUOTA_EXPECTED_REQUESTS: '129' })).toBe(129)
    expect(expectedRequestsFromEnv({ MT_QUOTA_EXPECTED_REQUESTS: '0' })).toBe(0)
    expect(expectedRequestsFromEnv({ MT_QUOTA_EXPECTED_REQUESTS: 'nope' })).toBe(1)
  })
})

describe('pre-flight guard on the picked OpenRouter backend', () => {
  const options = (quotaFetch: typeof fetch) => ({
    env: { MT_LLM_TOOL: 'openrouter-free', OPENROUTER_API_KEY: 'sk-or-test' },
    configPath: configFile(),
    expectedRequests: 129,
    quotaFetch,
  })

  beforeEach(() => {
    resetQuotaPreflight()
  })

  it('refuses before any chapter request when the key is short', async () => {
    const fetchImpl = vi.fn(async () => keyResponse(5, 995, 1000))
    const llm = pickLlmTool(options(fetchImpl as unknown as typeof fetch))
    const call = mockLlmCall(['should never run'])
    const run = llm.gate
      .with({ call })
      .invoke(createExchange({ prompt: 'chapter' }, { id: 'ex-1', meta: {}, variables: [] }), ctx)
    await expect(run).rejects.toBeInstanceOf(LlmQuotaShortfallError)
    await expect(run).rejects.toThrow(
      /quota short: need 129 request\(s\), 5 remaining across 1 key\(s\); short by 124/,
    )
    expect(call.calls).toHaveLength(0)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('proceeds and shards across pool keys when only the total covers the run', async () => {
    const fetchImpl = vi.fn(async () => keyResponse(70))
    const llm = pickLlmTool({
      ...options(fetchImpl as unknown as typeof fetch),
      env: { MT_LLM_TOOL: 'openrouter-pool', OPENROUTER_API_KEYS: 'a,b' },
    })
    const poolCtx = contextWith({
      OPENROUTER_API_KEYS: 'a,b',
      OPENROUTER_API_KEY: '',
      MT_LLM_API_KEY: '',
    })
    const call = mockLlmCall(['ok'])
    const res = await llm.gate
      .with({ call })
      .invoke(
        createExchange({ prompt: 'chapter' }, { id: 'ex-1', meta: {}, variables: [] }),
        poolCtx,
      )
    expect(call.calls).toHaveLength(1)
    expect(res.id).toBe('ex-1')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('runs the check once per key-set, not once per request', async () => {
    const fetchImpl = vi.fn(async () => keyResponse(1000))
    const llm = pickLlmTool(options(fetchImpl as unknown as typeof fetch))
    const call = mockLlmCall(['ok'])
    const gate = llm.gate.with({ call })
    for (const id of ['ex-1', 'ex-2']) {
      await gate.invoke(createExchange({ prompt: 'chapter' }, { id, meta: {}, variables: [] }), ctx)
    }
    expect(call.calls).toHaveLength(2)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('is opt-out with MT_QUOTA_GUARD=0', async () => {
    const fetchImpl = vi.fn(async () => keyResponse(0))
    const llm = pickLlmTool({
      ...options(fetchImpl as unknown as typeof fetch),
      env: {
        MT_LLM_TOOL: 'openrouter-free',
        OPENROUTER_API_KEY: 'sk-or-test',
        [QUOTA_GUARD_ENV]: '0',
      },
    })
    await llm.gate
      .with({ call: mockLlmCall(['ok']) })
      .invoke(createExchange({ prompt: 'chapter' }, { id: 'ex-1', meta: {}, variables: [] }), ctx)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('never checks a non-OpenRouter backend', async () => {
    const fetchImpl = vi.fn(async () => keyResponse(0))
    const llm = pickLlmTool({
      env: { MT_LLM_TOOL: 'mock' },
      configPath: configFile(),
      expectedRequests: 129,
      quotaFetch: fetchImpl as unknown as typeof fetch,
      mockSource: ['ok'],
    })
    await llm.gate.invoke(
      createExchange({ prompt: 'chapter' }, { id: 'ex-1', meta: {}, variables: [] }),
      ctx,
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
