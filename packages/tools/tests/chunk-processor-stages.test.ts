import type { MetricsEvent, MetricsRecorder, ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import type { ChunkBudget } from '../src/core/chunk-processor.js'
import { runChunkedText } from '../src/core/chunked-run.js'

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
    run: { runId: 'run-1', pipelineId: 'pipe-1', global: {}, metrics: recorder },
    step: { stepId: 'tool-chunks-1', name: 'tool', type: 'tool', index: 0 },
  } as unknown as ToolContext
  return { ctx, events }
}

function budget(inputBudget: number): ChunkBudget {
  return {
    limit: 1000,
    inputBudget,
    outputReserve: 0,
    thinkReserve: 0,
    overhead: 0,
    reserve: 0,
    model: 'mock',
  }
}

describe('runChunkedText stage chain', () => {
  it('exposes budget -> split -> process -> result around the per-chunk loop', async () => {
    const { ctx, events } = metricsHarness()
    const result = await runChunkedText<string>({
      mode: 'chunk',
      text: 'alpha beta gamma delta',
      budget: () => budget(2),
      single: async () => 'single',
      chunk: async (text, index) => `${index}:${text}`,
      merge: (parts) => parts.join('|'),
      splitUnit: 'word',
      concurrency: 1,
      ctx,
      exchangeId: 'ex-2',
      chainName: 'chunks-test',
    })

    expect(result.chunks).toBeGreaterThan(1)
    expect(result.value.split('|')).toHaveLength(result.chunks)
    expect(events.map((event) => event.stagePath)).toEqual([
      ['chunks-test', 'budget'],
      ['chunks-test', 'split'],
      ['chunks-test', 'process'],
      ['chunks-test', 'result'],
    ])
    expect(events.every((event) => event.outcome === 'ok')).toBe(true)
    expect(events.map((event) => event.exchangeId)).toEqual(Array(4).fill('ex-2'))
  })

  it('auto with text that fits runs the single-call path and records no budget', async () => {
    const { ctx, events } = metricsHarness()
    let calls = 0
    const result = await runChunkedText<string>({
      mode: 'auto',
      text: 'short text',
      budget: () => budget(1000),
      single: async () => {
        calls++
        return 'single'
      },
      chunk: async () => 'chunk',
      merge: (parts) => parts.join('|'),
      ctx,
      exchangeId: 'ex-3',
      chainName: 'chunks-auto',
    })

    expect(calls).toBe(1)
    expect(result).toEqual({ value: 'single', chunks: 0 })
    expect(events.map((event) => event.stagePath?.[1])).toEqual([
      'budget',
      'split',
      'process',
      'result',
    ])
  })
})
