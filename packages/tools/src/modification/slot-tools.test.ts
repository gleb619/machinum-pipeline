import type { AroundNext, Exchange, ToolContext } from '@mt/core'
import { itemOf, subscribeEvent, toExchange } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  COMMIT_MESSAGE_MAX_LENGTH,
  type MetricsAroundPayload,
  buildCommitMessage,
  commitTiming,
  createMetricsAround,
  gitMessageCreator,
  summarizeItem,
} from './slot-tools.js'

function makeCtx(overrides: { runId?: string; pipelineId?: string } = {}): ToolContext {
  return {
    run: {
      runId: overrides.runId ?? 'run-1',
      pipelineId: overrides.pipelineId ?? 'test-pipeline',
      startedAt: new Date().toISOString(),
      global: {
        project: { name: 'test', root: '/tmp' },
        defaults: {
          retry: { max: 3, backoffMs: 100, strategy: 'fixed' },
          onError: 'fail-run',
          concurrency: 1,
        },
        settings: {},
        env: {},
      },
      checkpoint: { stepId: 's1', depth: 0, path: [] },
      artifactsDir: '/tmp/artifacts',
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    },
    step: { stepId: 's1', name: 'tool', type: 'tool', index: 0 },
  }
}

function env(item: unknown, meta: Record<string, unknown> = {}): Exchange<unknown> {
  return toExchange({ id: 'e1', item, meta })
}

const resolveNext =
  (output: Exchange<unknown>): AroundNext =>
  async () =>
    output

describe('summarizeItem', () => {
  it('collapses whitespace and takes strings as-is', () => {
    expect(summarizeItem('  hello\n  world  ')).toBe('hello world')
  })

  it('counts arrays and reads the first known object field', () => {
    expect(summarizeItem(['a', 'b'])).toBe('2 items')
    expect(summarizeItem({ title: 'Chapter one', id: 'c1' })).toBe('Chapter one')
    expect(summarizeItem({ id: 'c1' })).toBe('c1')
    expect(summarizeItem({ other: 1 })).toBe('object')
  })

  it('degrades empty input to a stable noun', () => {
    expect(summarizeItem('')).toBe('item')
    expect(summarizeItem(null)).toBe('item')
    expect(summarizeItem(42)).toBe('42')
  })
})

describe('buildCommitMessage', () => {
  it('is deterministic, single-line and prefixed with mt(<pipelineId>)', () => {
    expect(buildCommitMessage('translate', 'Line one\nline two')).toBe(
      'mt(translate): Line one line two',
    )
  })

  it('truncates to the maximum subject length', () => {
    const message = buildCommitMessage('p', 'x'.repeat(500))
    expect(message).toHaveLength(COMMIT_MESSAGE_MAX_LENGTH)
    expect(message.endsWith('…')).toBe(true)
  })
})

describe('gitMessageCreator', () => {
  it('sets meta.commitMessage and passes the envelope through', async () => {
    const input = env('Hello chapter', { chapterNum: 3 })
    const out = await gitMessageCreator.invoke(input, makeCtx())
    expect(itemOf(out)).toBe('Hello chapter')
    expect(out.id).toBe('e1')
    expect(out.meta.chapterNum).toBe(3)
    expect(out.meta.commitMessage).toBe('mt(test-pipeline): Hello chapter')
  })

  it('keeps the message within the subject limit', async () => {
    const out = await gitMessageCreator.invoke(env('y'.repeat(300)), makeCtx())
    expect(String(out.meta.commitMessage)).toHaveLength(COMMIT_MESSAGE_MAX_LENGTH)
    expect(String(out.meta.commitMessage)).not.toContain('\n')
  })
})

describe('commitTiming', () => {
  it('records the wrapped invoke duration in meta.commitTimingMs', async () => {
    const output = env('done', { chapterNum: 1 })
    const out = await commitTiming(env('in'), makeCtx(), async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      return output
    })
    expect(out.meta.chapterNum).toBe(1)
    expect(typeof out.meta.commitTimingMs).toBe('number')
    expect(Number(out.meta.commitTimingMs)).toBeGreaterThanOrEqual(1)
  })

  it('does not alter the exchange on success', async () => {
    const input = env('same')
    const out = await commitTiming(input, makeCtx(), resolveNext(input))
    expect(itemOf(out)).toBe('same')
    expect(Object.keys(out.meta)).toEqual(['commitTimingMs'])
  })

  it('propagates errors unchanged', async () => {
    const failure = new Error('tool blew up')
    await expect(
      commitTiming(env('x'), makeCtx(), async () => {
        throw failure
      }),
    ).rejects.toBe(failure)
  })
})

describe('metricsAround', () => {
  const received: MetricsAroundPayload[] = []
  let unsubscribe: (() => void) | undefined

  afterEach(() => {
    unsubscribe?.()
    unsubscribe = undefined
    received.length = 0
  })

  it('publishes a metrics event with running counts and durations', async () => {
    unsubscribe = subscribeEvent('metrics-test', (event) => {
      received.push(event.payload as MetricsAroundPayload)
    })
    const around = createMetricsAround({ channel: 'metrics-test' })
    const ctx = makeCtx()

    await around(env('a'), ctx, resolveNext(env('a')))
    await around(env('b'), ctx, resolveNext(env('b')))

    expect(received).toHaveLength(2)
    const [first, second] = received
    expect(first).toMatchObject({
      runId: 'run-1',
      pipelineId: 'test-pipeline',
      stepId: 's1',
      outcome: 'ok',
      count: 1,
    })
    expect(second).toMatchObject({ outcome: 'ok', count: 2 })
    expect(Number(second?.totalDurationMs)).toBeGreaterThanOrEqual(Number(first?.totalDurationMs))
  })

  it('counts errors, publishes the message and rethrows', async () => {
    unsubscribe = subscribeEvent('metrics-error', (event) => {
      received.push(event.payload as MetricsAroundPayload)
    })
    const around = createMetricsAround({ channel: 'metrics-error' })
    const failure = new Error('boom')

    await expect(
      around(env('x'), makeCtx(), async () => {
        throw failure
      }),
    ).rejects.toBe(failure)

    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject({ outcome: 'error', errorMessage: 'boom', count: 1 })
  })
})
