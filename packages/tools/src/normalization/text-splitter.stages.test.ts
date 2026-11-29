import { StageError, createExchange, getVariable, itemOf } from '@mt/core'
import type {
  MetricsEvent,
  MetricsRecorder,
  SplitterContext,
  TokenSplitStrategy,
  ToolContext,
} from '@mt/core'
import { describe, expect, it } from 'vitest'
import {
  createSeriesSplitTool,
  createSeriesSplitter,
  createTokenSplitter,
} from './text-splitter.js'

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
    step: { stepId: 'tool-split-1', name: 'splitter', type: 'tool', index: 1 },
  } as unknown as ToolContext
  return { ctx, events }
}

/** Ten sentences on one line: no paragraph break, so only the fallback chain can cut it. */
function sentenceRun(count = 10): string {
  return Array.from(
    { length: count },
    (_, index) => `Sentence ${index + 1} carries a handful of words and ends here.`,
  ).join(' ')
}

/** Strategy that never helps, forcing the `fallback` stage to do the splitting. */
const wholeStrategy: TokenSplitStrategy = { name: 'whole', split: (text) => [text] }

describe('token-splitter stage chain', () => {
  it('reports one stage event per named phase, in pipeline order', async () => {
    const { ctx, events } = metricsHarness()
    const splitter = createTokenSplitter({ strategy: wholeStrategy, maxTokens: 40 })

    const result = await splitter.invoke(createExchange(sentenceRun()), ctx)

    expect(events.map((event) => event.stagePath)).toEqual([
      ['token-splitter', 'detect'],
      ['token-splitter', 'split'],
      ['token-splitter', 'fallback'],
      ['token-splitter', 'emit'],
    ])
    expect(events.map((event) => event.toolName)).toEqual(Array(4).fill('token-splitter'))
    expect(events.map((event) => event.exchangeId)).toEqual(Array(4).fill(result.id))
    expect(events.every((event) => event.outcome === 'ok')).toBe(true)
  })

  it('makes the oversized-chunk fallback a visible stage that does the work', async () => {
    const { ctx, events } = metricsHarness()
    const limit = 40
    const splitter = createTokenSplitter({ strategy: wholeStrategy, maxTokens: limit })

    const result = await splitter.invoke(createExchange(sentenceRun()), ctx)
    const chunks = itemOf(result) ?? []

    expect(chunks.length).toBeGreaterThan(1)
    expect(getVariable(result, 'split')).toBe(true)
    expect(getVariable(result, 'chunkCount')).toBe(chunks.length)
    // The strategy recorded itself, the fallback levels recorded theirs.
    expect(getVariable<string>(result, 'strategy')).toContain('+')
    expect(events.filter((event) => event.stagePath?.[1] === 'fallback')).toHaveLength(1)
  })

  it('attributes a strategy failure to the split stage', async () => {
    const { ctx, events } = metricsHarness()
    const broken: TokenSplitStrategy = {
      name: 'broken',
      split: () => {
        throw new Error('strategy exploded')
      },
    }
    const splitter = createTokenSplitter({ strategy: broken, maxTokens: 5 })

    const failure = await splitter
      .invoke(createExchange(sentenceRun()), ctx)
      .catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(StageError)
    expect(failure).toMatchObject({ stage: 'split', index: 1, chain: 'token-splitter' })
    expect(events.map((event) => [event.stagePath, event.outcome])).toEqual([
      [['token-splitter', 'detect'], 'ok'],
      [['token-splitter', 'split'], 'error'],
    ])
  })
})

describe('series-split stage chain', () => {
  const CHAPTER = [
    '# Chapter One',
    '',
    ...Array.from({ length: 8 }, (_, index) => [
      `Paragraph ${index + 1} opens with a long descriptive line that carries real weight.`,
      `Paragraph ${index + 1} closes with another long reflective line to add more bulk.`,
    ]).flatMap((lines) => [...lines, '']),
  ].join('\n')

  const PHASES = ['parse', 'body', 'plan', 'partition', 'emit']

  it('runs parse → body → plan → partition → emit for a split chapter', async () => {
    const { ctx, events } = metricsHarness()
    const tool = createSeriesSplitTool({ parts: 4 })

    const result = await tool.invoke(createExchange(CHAPTER), ctx)

    expect(events.map((event) => event.stagePath?.[1])).toEqual(PHASES)
    expect(getVariable(result, 'partCount')).toBe(4)
    expect(itemOf(result)).toHaveLength(4)
  })

  it('keeps every phase observable when the chapter stays whole', async () => {
    const { ctx, events } = metricsHarness()
    const tool = createSeriesSplitTool({ parts: 2, shouldSplit: () => false })

    const result = await tool.invoke(createExchange(CHAPTER), ctx)

    expect(events.map((event) => event.stagePath?.[1])).toEqual(PHASES)
    expect(events.every((event) => event.outcome === 'ok')).toBe(true)
    expect(itemOf(result)).toEqual([CHAPTER])
    expect(getVariable(result, 'series')).toBeUndefined()
  })

  it('records stage metrics from the splitter path, which carries no step identity', async () => {
    const events: MetricsEvent[] = []
    const recorder: MetricsRecorder = {
      runId: 'run-1',
      record: (event) => {
        events.push(event)
      },
      close: async () => {},
    }
    const splitterCtx = {
      run: { runId: 'run-1', pipelineId: 'pipe-1', global: {}, metrics: recorder },
    } as unknown as SplitterContext

    const parts = await createSeriesSplitter({ parts: 2 }).split(
      createExchange(CHAPTER),
      splitterCtx,
    )

    expect(parts).toHaveLength(2)
    expect(events).toHaveLength(PHASES.length)
    expect(events.every((event) => event.stepName === '')).toBe(true)
    expect(events[0]?.toolName).toBe('series-split')
  })
})
