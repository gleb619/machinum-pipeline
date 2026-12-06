import { createExchange } from '@mt/core'
import type { MetricsEvent, MetricsRecorder, ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { createLlmGate, mockLlmCall } from '../src/core/llm-gate.js'
import { translateText } from '../src/core/translate-text.js'

function metricsHarness() {
  const events: MetricsEvent[] = []
  const recorder: MetricsRecorder = {
    runId: 'run-1',
    record: (event) => {
      events.push(event)
    },
    close: async () => {},
  }
  const ctx = {
    run: {
      runId: 'run-1',
      pipelineId: 'pipe-1',
      global: { settings: {}, env: {} },
      metrics: recorder,
    },
    step: { stepId: 'tool-gate-1', name: 'gate', type: 'tool', index: 0 },
  } as unknown as ToolContext
  return { ctx, events }
}

const input = { prompt: 'ping' }

describe('LLM gate stage chain', () => {
  it('runs prepare -> fit -> call -> parse -> emit as named stages', async () => {
    const { ctx, events } = metricsHarness()
    const gate = createLlmGate({ name: 'timed-gate' }).with({ call: mockLlmCall(['pong']) })

    await gate.invoke(createExchange(input, { id: 'ex-1', meta: {}, variables: [] }), ctx)

    expect(events.map((event) => event.stagePath)).toEqual([
      ['timed-gate', 'prepare'],
      ['timed-gate', 'fit'],
      ['timed-gate', 'call'],
      ['timed-gate', 'parse'],
      ['timed-gate', 'emit'],
    ])
    expect(events.every((event) => event.outcome === 'ok')).toBe(true)
    expect(events.map((event) => event.toolName)).toEqual(Array(5).fill('timed-gate'))
    expect(events.map((event) => event.exchangeId)).toEqual(Array(5).fill('ex-1'))
  })

  it('measures the call stage on its own', async () => {
    const { ctx, events } = metricsHarness()
    const slow = mockLlmCall(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return 'pong'
    })
    const gate = createLlmGate({ name: 'timed-gate' }).with({ call: slow })

    await gate.invoke(createExchange(input, { id: 'ex-1', meta: {}, variables: [] }), ctx)

    const call = events.find((event) => event.stagePath?.[1] === 'call')
    expect(call?.durationMs).toBeGreaterThanOrEqual(15)
    // Every stage is timed on its own, not just the chain as a whole.
    expect(events.every((event) => event.durationMs >= 0)).toBe(true)
  })

  it('keeps a swapped slot staged and attributes a parse failure to the parse stage', async () => {
    const { ctx, events } = metricsHarness()
    const gate = createLlmGate({ name: 'json-gate', responseFormat: 'json', jsonRetries: 0 }).with({
      call: mockLlmCall(['not json']),
    })

    await expect(
      gate.invoke(createExchange(input, { id: 'ex-1', meta: {}, variables: [] }), ctx),
    ).rejects.toThrow(/Could not parse/)

    const parse = events.find((event) => event.stagePath?.[1] === 'parse')
    expect(parse?.outcome).toBe('error')
    expect(events.some((event) => event.stagePath?.[1] === 'emit')).toBe(false)
  })

  it('stages the translate-text gate (prepare/call/parse visible)', async () => {
    const { ctx, events } = metricsHarness()
    const gate = translateText.with({ call: mockLlmCall(['Привет.']) })

    const out = await gate.invoke(
      createExchange({ text: 'Hi.', targetLang: 'ru' }, { id: 'ex-2', meta: {}, variables: [] }),
      ctx,
    )

    expect(events.map((event) => event.stagePath)).toEqual(
      ['prepare', 'fit', 'call', 'parse', 'emit'].map((stage) => ['translate-text', stage]),
    )
    expect(events.every((event) => event.exchangeId === 'ex-2')).toBe(true)
    expect(out.id).toBe('ex-2')
  })
})
