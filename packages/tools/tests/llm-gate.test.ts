import { createExchange, defineTool, getVariable, itemOf, setVariable, withItem } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LlmHttpRequest } from '../src/core/llm-client.js'
import { LlmContextLengthError, LlmParseError } from '../src/core/llm-errors.js'
import {
  type GateOutput,
  type GateState,
  createLlmGate,
  extractJson,
  llmGate,
  mockLlmCall,
} from '../src/core/llm-gate.js'
import { llmTranslate } from '../src/core/llm-translate.js'
import { chatCompletion, runPrompt } from '../src/core/openrouter-tool.js'
import { lintLineParity, parityFeedback } from '../src/verification/line-parity-linter.js'
import { varsOf } from './helpers/llm-vars.js'

const ctx = {} as ToolContext
const ctxWith = (global: Record<string, unknown>): ToolContext =>
  ({ run: { global: { settings: {}, env: {}, ...global } } }) as unknown as ToolContext

afterEach(() => vi.unstubAllGlobals())

function stubFetch(content = 'pong') {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { body: string }) => {
      calls.push({ url, body: JSON.parse(init.body) })
      return new Response(
        JSON.stringify({
          choices: [{ message: { content } }],
          model: 'resp-model',
          usage: { total_tokens: 7, prompt_tokens: 4, completion_tokens: 3 },
        }),
        { status: 200 },
      )
    }),
  )
  return calls
}

describe('existing tools keep their contract', () => {
  it('chatCompletion posts legacy body to the router and returns the legacy shape', async () => {
    const calls = stubFetch()
    const out = await chatCompletion.invoke(
      createExchange(
        {
          messages: [{ role: 'user', content: 'ping' }],
          systemPrompt: 'be brief',
          temperature: 0.3,
          maxTokens: 50,
        },
        { id: 'ex-test', meta: { keep: 1 }, variables: [] },
      ),
      ctxWith({ routerUrl: 'http://router:9' }),
    )
    expect(calls[0]?.url).toBe('http://router:9/api/chat/completions')
    expect(calls[0]?.body).toEqual({
      model: 'openai/gpt-4o-mini',
      messages: [
        { role: 'system', content: 'be brief' },
        { role: 'user', content: 'ping' },
      ],
      temperature: 0.3,
      max_tokens: 50,
    })
    expect(itemOf(out)).toEqual({
      content: 'pong',
      model: 'resp-model',
      tokens: 7,
      promptTokens: 4,
      completionTokens: 3,
    })
    expect(out.meta).toMatchObject({ keep: 1 })
    expect(varsOf(out)).toMatchObject({ chatCompletion: true, count: 1 })
    expect(getVariable(out, 'llmUsage')).toMatchObject({ totalTokens: 7, calls: 1 })
  })

  it('chatCompletion batch: item is the array of outputs (legacy)', async () => {
    stubFetch()
    const mk = (t: string) => ({ messages: [{ role: 'user' as const, content: t }] })
    const out = await chatCompletion.invoke(
      createExchange(mk('a'), {
        id: 'ex-test',
        meta: {},
        variables: [],
        items: [mk('a'), mk('b')],
      }),
      ctxWith({ routerUrl: 'http://r' }),
    )
    expect(Array.isArray(itemOf(out))).toBe(true)
    expect(getVariable(out, 'count')).toBe(2)
  })

  it('runPrompt wraps prompt into a user message', async () => {
    const calls = stubFetch()
    const out = await runPrompt.invoke(
      createExchange(
        { prompt: 'hello', model: 'x/y', systemPrompt: 'sys' },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctxWith({ routerUrl: 'http://r' }),
    )
    expect(calls[0]?.body.model).toBe('x/y')
    expect(calls[0]?.body.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hello' },
    ])
    expect(varsOf(out)).toMatchObject({ runPrompt: true, count: 1 })
  })

  it('failures keep the legacy message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 400 })),
    )
    await expect(
      chatCompletion.invoke(
        createExchange(
          { messages: [{ role: 'user', content: 'x' }] },
          { id: 'ex-test', meta: {}, variables: [] },
        ),
        ctxWith({ routerUrl: 'http://r' }),
      ),
    ).rejects.toThrow('Chat completion failed: 400 nope')
  })

  it('exposes slots prepare/fit/call/parse/emit', () => {
    expect(Object.keys(chatCompletion.slots)).toEqual(['prepare', 'fit', 'call', 'parse', 'emit'])
  })
})

describe('slot override', () => {
  const input = { messages: [{ role: 'user' as const, content: 'q' }] }

  it('mockLlmCall replaces call: no network, original untouched', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const mock = mockLlmCall(['first', 'second'])
    const gate = chatCompletion.with({ call: mock })
    const a = await gate.invoke(
      createExchange(input, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    const b = await gate.invoke(
      createExchange(input, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect((itemOf(a) as { content: string }).content).toBe('first')
    expect((itemOf(b) as { content: string }).content).toBe('second')
    expect(mock.calls).toHaveLength(2)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(chatCompletion.slots.call).not.toBe(mock)
  })

  it('mockLlmCall accepts a function and sees the prepared request', async () => {
    const gate = chatCompletion.with({
      call: mockLlmCall((req) => `echo:${req.messages.at(-1)?.content}:${req.model}`),
    })
    const out = await gate.invoke(
      createExchange({ ...input, model: 'm1' }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect((itemOf(out) as { content: string }).content).toBe('echo:q:m1')
  })

  it('swap fit with a custom function slot', async () => {
    const mock = mockLlmCall(['ok'])
    const gate = chatCompletion.with({
      call: mock,
      fit: async (env: Exchange<unknown>) => {
        const s = itemOf(env) as GateState
        const request = s.request as NonNullable<GateState['request']>
        return withItem(env, {
          ...s,
          request: { ...request, messages: request.messages.slice(-1) },
        })
      },
    })
    await gate.invoke(
      createExchange(
        {
          messages: [
            { role: 'user', content: 'old' },
            { role: 'assistant', content: 'older' },
            { role: 'user', content: 'new' },
          ],
        },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    expect(mock.calls[0]?.messages).toEqual([{ role: 'user', content: 'new' }])
  })

  it('unknown slot name throws', () => {
    expect(() => chatCompletion.with({ nope: mockLlmCall() } as never)).toThrow(/no slot 'nope'/)
  })

  it('swap built-in fit strategy via gate factory options', async () => {
    const msgs = Array.from({ length: 6 }, (_, i) => ({
      role: i % 2 ? ('assistant' as const) : ('user' as const),
      content: `m${i}`.padEnd(40, '.'),
    }))
    const mk = (strategies: string[]) => {
      const mock = mockLlmCall(['ok'])
      const gate = createLlmGate({
        name: 'g',
        context: { maxTokens: 30, strategies, countTokens: (t) => Math.ceil(t.length / 4) },
      }).with({ call: mock })
      return { gate, mock }
    }
    const a = mk(['dropOldest'])
    const outA = await a.gate.invoke(
      createExchange({ messages: msgs }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(a.mock.calls[0]?.messages.length).toBeLessThan(6)
    expect(a.mock.calls[0]?.messages.at(-1)?.content).toBe(msgs[5]?.content)
    expect(getVariable(outA, 'contextWindow')).toMatchObject({
      budget: 30,
      applied: [{ name: 'dropOldest' }],
    })
  })
})

describe('prompt customization through the gate', () => {
  const tin = { text: 'Hello', targetLang: 'ru', sourceLang: 'en' }

  it('default templates', async () => {
    const mock = mockLlmCall(['  Привет  '])
    const out = await llmTranslate
      .with({ call: mock })
      .invoke(createExchange(tin, { id: 'ex-test', meta: {}, variables: [] }), ctx)
    expect(mock.calls[0]?.messages[0]?.content).toContain('from en to ru')
    expect(mock.calls[0]?.messages[1]).toEqual({ role: 'user', content: 'Hello' })
    expect(itemOf(out)).toMatchObject({ translatedText: 'Привет' })
    expect(getVariable(out, 'translated')).toBe(true)
  })

  it('meta.prompts override', async () => {
    const mock = mockLlmCall(['x'])
    await llmTranslate.with({ call: mock }).invoke(
      createExchange(tin, {
        id: 'ex-test',
        meta: { prompts: { 'translate.system': 'META {{targetLang}}' } },
        variables: [],
      }),
      ctx,
    )
    expect(mock.calls[0]?.messages[0]?.content).toBe('META ru')
  })

  it('env (ctx env) and settings override', async () => {
    const mock = mockLlmCall(['x'])
    await llmTranslate
      .with({ call: mock })
      .invoke(
        createExchange(tin, { id: 'ex-test', meta: {}, variables: [] }),
        ctxWith({ env: { MT_PROMPT_TRANSLATE_SYSTEM: 'ENV {{targetLang}}' } }),
      )
    expect(mock.calls[0]?.messages[0]?.content).toBe('ENV ru')
    await llmTranslate.with({ call: mock }).invoke(
      createExchange(tin, { id: 'ex-test', meta: {}, variables: [] }),
      ctxWith({
        settings: { 'prompts.translate.system': 'SET {{targetLang}}' },
        env: { MT_PROMPT_TRANSLATE_SYSTEM: 'ENV' },
      }),
    )
    expect(mock.calls[1]?.messages[0]?.content).toBe('SET ru')
  })

  it('factory option wins; missing var is a clear error', async () => {
    const g = createLlmGate({
      name: 'g',
      prompts: { 'translate.system': 'TOOL {{nope}}' },
      normalize: () => ({
        systemPromptName: 'translate.system',
        prompt: 'u',
        vars: {},
      }),
    }).with({ call: mockLlmCall() })
    await expect(
      g.invoke(createExchange({}, { id: 'ex-test', meta: {}, variables: [] }), ctx),
    ).rejects.toThrow(/missing variable.*nope/)
  })
})

describe('json mode / parse slot', () => {
  const jin = { prompt: 'give json', responseFormat: 'json' as const }

  it('extractJson handles fences and prose', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(extractJson('Sure! {"a":[1,2]} done')).toEqual({ a: [1, 2] })
    expect(() => extractJson('nothing')).toThrow()
  })

  it('parses valid json into output.json', async () => {
    const out = await llmGate
      .with({ call: mockLlmCall(['{"ok":true}']) })
      .invoke(createExchange(jin, { id: 'ex-test', meta: {}, variables: [] }), ctx)
    expect((itemOf(out) as { json: unknown }).json).toEqual({ ok: true })
  })

  it('corrective retry: asks again with a correction message, bounded', async () => {
    const mock = mockLlmCall(['not json', '{"fixed":1}'])
    const out = await llmGate
      .with({ call: mock })
      .invoke(createExchange(jin, { id: 'ex-test', meta: {}, variables: [] }), ctx)
    expect((itemOf(out) as { json: unknown }).json).toEqual({ fixed: 1 })
    expect(mock.calls).toHaveLength(2)
    const second = mock.calls[1]?.messages ?? []
    expect(second.at(-2)).toEqual({ role: 'assistant', content: 'not json' })
    expect(second.at(-1)?.content).toMatch(/not valid JSON/)
    expect((getVariable(out, 'llmUsage') as { calls: number }).calls).toBe(2)
  })

  it('gives up after jsonRetries with LlmParseError', async () => {
    const mock = mockLlmCall(['bad'])
    const gate = createLlmGate({ name: 'g', jsonRetries: 1 }).with({ call: mock })
    await expect(
      gate.invoke(createExchange(jin, { id: 'ex-test', meta: {}, variables: [] }), ctx),
    ).rejects.toBeInstanceOf(LlmParseError)
    expect(mock.calls).toHaveLength(2)
  })

  it('validate() rejection triggers a retry too', async () => {
    const mock = mockLlmCall(['{"n":"x"}', '{"n":2}'])
    const gate = createLlmGate({
      name: 'g',
      validate: (j) => {
        if (typeof (j as { n: unknown }).n !== 'number') throw new Error('n must be number')
        return j
      },
    }).with({ call: mock })
    const out = await gate.invoke(
      createExchange(jin, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect((itemOf(out) as { json: unknown }).json).toEqual({ n: 2 })
  })
})

describe('content validation retry: feedback into the next attempt (T138)', () => {
  it('rejects via check(), re-asks with the rejection reason appended', async () => {
    const mock = mockLlmCall(['He walked in.', 'Он вошёл.'])
    const gate = createLlmGate({
      name: 'g',
      check: (content) => {
        if (!/[Ѐ-ӿ]/.test(content)) throw new Error('no Cyrillic in reply')
      },
    }).with({ call: mock })
    const out = await gate.invoke(
      createExchange({ prompt: 'translate' }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect((itemOf(out) as GateOutput).content).toBe('Он вошёл.')
    expect(mock.calls).toHaveLength(2)
    const second = mock.calls[1]?.messages ?? []
    expect(second.at(-2)).toEqual({ role: 'assistant', content: 'He walked in.' })
    expect(second.at(-1)?.content).toMatch(/no Cyrillic/)
    expect((getVariable(out, 'llmUsage') as { calls: number }).calls).toBe(2)
  })

  it('records the last rejection reason on GateState.feedback', async () => {
    const seen: Array<string | undefined> = []
    const gate = createLlmGate({
      name: 'g',
      check: (content) => {
        if (content === 'bad') throw new Error('measured: ratio 0.10 below 0.30')
      },
      toOutput: (state) => {
        seen.push(state.feedback)
        return {
          content: state.response?.content ?? '',
          model: state.response?.model ?? '',
          tokens: 0,
          promptTokens: 0,
          completionTokens: 0,
        }
      },
    }).with({ call: mockLlmCall(['bad', 'good']) })
    await gate.invoke(
      createExchange({ prompt: 'q' }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(seen).toEqual(['measured: ratio 0.10 below 0.30'])
  })

  it('gives up after checkRetries with the reason', async () => {
    const mock = mockLlmCall(['He walked in.'])
    const gate = createLlmGate({
      name: 'g',
      checkRetries: 1,
      check: () => {
        throw new Error('still latin')
      },
    }).with({ call: mock })
    await expect(
      gate.invoke(createExchange({ prompt: 'q' }, { id: 'ex-test', meta: {}, variables: [] }), ctx),
    ).rejects.toThrow(/still latin/)
    expect(mock.calls).toHaveLength(2)
  })

  it('check() is awaited and the corrective template is overridable', async () => {
    const mock = mockLlmCall(['nope', 'fine'])
    const gate = createLlmGate({
      name: 'g',
      prompts: { 'validation.correction': 'FIX THIS: {{error}}' },
      check: async (content) => {
        await Promise.resolve()
        if (content === 'nope') throw new Error('ratio too low')
      },
    }).with({ call: mock })
    await gate.invoke(
      createExchange({ prompt: 'q' }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(mock.calls[1]?.messages.at(-1)?.content).toBe('FIX THIS: ratio too low')
  })

  it('ports the ranobe-tl loop: lintLineParity feedback steers the retry', async () => {
    const en = 'He walked slowly into the great hall of the old keep.'
    const mock = mockLlmCall([en, 'Он медленно вошёл в большой зал старого замка.'])
    const gate = createLlmGate<{ en: string }, GateOutput>({
      name: 'g',
      normalize: (input) => ({ prompt: input.en }),
      check: (content, input) => {
        const report = lintLineParity(input.en, content)
        if (!report.ok) throw new Error(parityFeedback(report))
      },
    }).with({ call: mock })
    const out = await gate.invoke(
      createExchange({ en }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(mock.calls).toHaveLength(2)
    expect(mock.calls[1]?.messages.at(-1)?.content).toContain('Cyrillic ratio')
    expect((itemOf(out) as GateOutput).content).toContain('вошёл')
  })
})

describe('context-length shrink-and-retry', () => {
  const big = {
    messages: [
      { role: 'system' as const, content: 'sys' },
      ...Array.from({ length: 8 }, (_, i) => ({
        role: i % 2 ? ('assistant' as const) : ('user' as const),
        content: `turn${i} ${'w'.repeat(80)}`,
      })),
      { role: 'user' as const, content: 'final question' },
    ],
  }

  it('shrinks via fit slot and retries when enabled', async () => {
    let n = 0
    const mock = mockLlmCall(
      (req) => {
        n++
        if (n === 1) return new LlmContextLengthError('too long')
        return `ok:${req.messages.length}`
      },
      { shrinkOnContextError: true },
    )
    const gate = createLlmGate({ name: 'g', shrinkOnContextError: true }).with({ call: mock })
    const out = await gate.invoke(
      createExchange(big, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(mock.calls).toHaveLength(2)
    expect(mock.calls[1]?.messages.length).toBeLessThan(mock.calls[0]?.messages.length ?? 0)
    expect(mock.calls[1]?.messages.at(-1)?.content).toBe('final question')
    expect(mock.calls[1]?.messages[0]?.role).toBe('system')
    expect(
      (getVariable(out, 'contextWindow') as { applied: unknown[] }).applied.length,
    ).toBeGreaterThan(0)
  })

  it('disabled by default: error surfaces', async () => {
    const mock = mockLlmCall(() => new LlmContextLengthError('too long'))
    await expect(
      chatCompletion
        .with({ call: mock })
        .invoke(createExchange(big, { id: 'ex-test', meta: {}, variables: [] }), ctx),
    ).rejects.toBeInstanceOf(LlmContextLengthError)
    expect(mock.calls).toHaveLength(1)
  })

  it('real call slot: transport 400 context error -> shrink -> success', async () => {
    const seen: LlmHttpRequest[] = []
    const gate = createLlmGate({
      name: 'g',
      shrinkOnContextError: 2,
      llm: { retry: { max: 0, backoffMs: 0, strategy: 'fixed' } },
      transport: async (r) => {
        seen.push(r)
        return seen.length === 1
          ? { status: 400, body: 'This model maximum context length is 100 tokens' }
          : {
              status: 200,
              body: JSON.stringify({ choices: [{ message: { content: 'fine' } }], usage: {} }),
            }
      },
    })
    const out = await gate.invoke(
      createExchange(big, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect((itemOf(out) as { content: string }).content).toBe('fine')
    expect(seen).toHaveLength(2)
    expect(JSON.parse(seen[1]?.body ?? '{}').messages.length).toBeLessThan(
      JSON.parse(seen[0]?.body ?? '{}').messages.length,
    )
  })
})

describe('config reaches the call slot', () => {
  it('per-call llm layer > tool > meta; provider/baseUrl/apiKey honoured, usage + cost in meta', async () => {
    const seen: LlmHttpRequest[] = []
    const gate = createLlmGate({
      name: 'g',
      llm: { provider: 'openai', model: 'tool-model', apiKey: 'sk-tool' },
      transport: async (r) => {
        seen.push(r)
        return {
          status: 200,
          body: JSON.stringify({
            choices: [{ message: { content: 'x' } }],
            usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3, cost: 0.5 },
          }),
        }
      },
    })
    const out = await gate.invoke(
      createExchange(
        { prompt: 'p', llm: { baseUrl: 'http://local:1/v1' } },
        { id: 'ex-test', meta: { llm: { model: 'meta-model' } }, variables: [] },
      ),
      ctx,
    )
    expect(seen[0]?.url).toBe('http://local:1/v1/chat/completions')
    expect(seen[0]?.headers.Authorization).toBe('Bearer sk-tool')
    expect(JSON.parse(seen[0]?.body ?? '{}').model).toBe('tool-model')
    expect(getVariable(out, 'llmUsage')).toMatchObject({ totalTokens: 3, costUsd: 0.5, calls: 1 })
  })

  it('custom slot tool can be a defineTool', async () => {
    const custom = defineTool<GateState, GateState>({
      name: 'c',
      version: '1',
      description: 'c',
      invoke: async (env) =>
        withItem(env, {
          ...(itemOf(env) as GateState),
          response: {
            content: 'custom',
            model: 'c',
            usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          },
        }),
    })
    const out = await llmGate
      .with({ call: custom })
      .invoke(createExchange({ prompt: 'x' }, { id: 'ex-test', meta: {}, variables: [] }), ctx)
    expect((itemOf(out) as { content: string }).content).toBe('custom')
  })
})

describe('exchange propagation through gate tools', () => {
  it('keeps id, meta and pre-existing variables, and reads llm/prompts from variables', async () => {
    const seed = setVariable(
      createExchange(
        { messages: [{ role: 'user' as const, content: 'x' }] },
        { id: 'ex-keep', meta: { chapterId: 'c1' } },
      ),
      'carried',
      42,
    )
    const withLlm = setVariable(seed, 'llm', { model: 'var-model' })
    const mock = mockLlmCall(['ok'])
    const out = await chatCompletion.with({ call: mock }).invoke(withLlm, ctx)
    expect(out.id).toBe('ex-keep')
    expect(out.meta).toEqual({ chapterId: 'c1' })
    expect(getVariable(out, 'carried')).toBe(42)
    expect(mock.calls[0]?.model).toBe('var-model')
  })
})
