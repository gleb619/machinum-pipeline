import { StageError, defineStage } from '@mt/core'
import type { MetricsEvent, MetricsRecorder, ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { stageErrorMessage, toolStageChain } from './stage-chain.js'

/** Tool context with an in-memory recorder, plus the events it collected. */
function metricsHarness(stepId = 'tool-split-1') {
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
    step: { stepId, name: 'splitter', type: 'tool', index: 2 },
  } as unknown as ToolContext
  return { ctx, events }
}

const stages = [
  defineStage('first', (n: number) => n + 1),
  defineStage('second', async (n: number) => `v=${n}`),
]

describe('toolStageChain', () => {
  it('runs the stages in order and returns the last output without a recorder', async () => {
    // Tools type their context as `ToolContext` but can receive nothing at runtime
    // (file helpers, CLI callers); the chain must pass that through.
    const noCtx = undefined as unknown as ToolContext
    const chain = toolStageChain<number, string, ToolContext>('bare', undefined, 'ex-1', ...stages)
    expect(await chain(1, noCtx)).toBe('v=2')
    expect(chain.stages.map((stage) => stage.name)).toEqual(['first', 'second'])
  })

  it('emits one ok stage event per stage, in order, with the run identity', async () => {
    const { ctx, events } = metricsHarness()
    const chain = toolStageChain<number, string, ToolContext>('fmt', ctx, 'ex-9', ...stages)

    expect(await chain(1, ctx)).toBe('v=2')
    expect(events.map((event) => event.stagePath)).toEqual([
      ['fmt', 'first'],
      ['fmt', 'second'],
    ])
    expect(events.map((event) => event.runId)).toEqual(['run-1', 'run-1'])
    expect(events.map((event) => event.pipelineId)).toEqual(['pipe-1', 'pipe-1'])
    expect(events.map((event) => event.stepName)).toEqual(['tool-split-1', 'tool-split-1'])
    expect(events.map((event) => event.toolName)).toEqual(['fmt', 'fmt'])
    expect(events.map((event) => event.exchangeId)).toEqual(['ex-9', 'ex-9'])
    expect(events.map((event) => event.stepType)).toEqual(['stage', 'stage'])
    expect(events.map((event) => event.outcome)).toEqual(['ok', 'ok'])
    for (const event of events) {
      expect(event.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      expect(event.durationMs).toBeGreaterThanOrEqual(0)
    }
  })

  it('records an error event for the failing stage and skips the rest', async () => {
    const { ctx, events } = metricsHarness()
    const boom = defineStage('boom', () => {
      throw new Error('nope')
    })
    const later = defineStage('later', () => 'unreachable')
    const chain = toolStageChain<number, string, ToolContext>('bad', ctx, 'ex-1', boom, later)

    await expect(chain(1, ctx)).rejects.toBeInstanceOf(StageError)
    expect(events).toHaveLength(1)
    expect(events[0]?.stagePath).toEqual(['bad', 'boom'])
    expect(events[0]?.outcome).toBe('error')
    expect(events[0]?.errorMessage).toContain('nope')
  })

  it('keeps per-invoke identity out of shared state when a tool is reused', async () => {
    const first = metricsHarness('tool-a')
    const second = metricsHarness('tool-b')
    // One tool instance, two invokes: a chain cached on the tool would leak both interceptors
    // into both runs (and record every stage twice).
    const invoke = (ctx: ToolContext) =>
      toolStageChain<number, string, ToolContext>('reused', ctx, 'ex-1', ...stages)(1, ctx)

    await invoke(first.ctx)
    await invoke(second.ctx)

    expect(first.events.map((event) => event.stepName)).toEqual(['tool-a', 'tool-a'])
    expect(second.events.map((event) => event.stepName)).toEqual(['tool-b', 'tool-b'])
  })

  it('skips the metrics interceptor for a partial context (no run, no recorder)', async () => {
    const partial = { run: { global: {} } } as unknown as ToolContext
    const chain = toolStageChain<number, string, ToolContext>('partial', partial, 'ex-1', ...stages)
    expect(await chain(1, partial)).toBe('v=2')
  })

  it('rethrows a stage failure carrying retry data unchanged, after recording it', async () => {
    const { ctx, events } = metricsHarness()
    class DomainError extends Error {
      readonly retryable = true
    }
    const boom = defineStage('boom', () => {
      throw new DomainError('retry me')
    })
    const chain = toolStageChain<number, string, ToolContext>('dom', ctx, 'ex-1', boom)

    await expect(chain(1, ctx)).rejects.toBeInstanceOf(DomainError)
    expect(events).toHaveLength(1)
    expect(events[0]?.stagePath).toEqual(['dom', 'boom'])
    expect(events[0]?.outcome).toBe('error')
  })
})

describe('stageErrorMessage', () => {
  it('unwraps the cause of a StageError', () => {
    const error = new StageError(
      { chain: 'md-formatter', stage: 'stringify', index: 3, path: ['md-formatter'] },
      new Error('bad yaml'),
    )
    expect(stageErrorMessage(error)).toBe('bad yaml')
  })

  it('passes a plain error through and stringifies anything else', () => {
    expect(stageErrorMessage(new Error('plain'))).toBe('plain')
    expect(stageErrorMessage(404)).toBe('404')
  })
})
