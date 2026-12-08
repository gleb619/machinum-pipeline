import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { createExchange, itemOf } from '../../src/exchange.js'
import type { Envelope, GlobalContext, Pipeline, RunStateData } from '../../src/types.js'
import { registry } from '../../src/uri.js'

/**
 * Resume cursor after a fan-out (T601).
 *
 * One source item turns into three target writes. The cursor counts SOURCE ITEMS: it may only
 * pass item 0 once all three of its outputs reached the target. Counting target writes instead
 * resumes at source item 3 — skipping items 1 and 2 entirely, which this probe would catch.
 */

const persistedStates: RunStateData[] = []
/** Values written per attempt, in write order: attempt 0 is killed, attempt 1 resumes. */
const attempts: number[][] = []
/** 1-based write number of the first attempt that throws; 0 disables the failure. */
let failOnWrite = 0
/** Writes the target reports as durable; a failed write does not count. */
let committed = 0
/** Context each `open()` received: the resume position in source items and in written lines. */
const openContexts: Array<{ resumeCursor?: number; resumeWrites?: number }> = []

vi.mock('../../src/store.js', () => ({
  Store: class {
    ensureDir = vi.fn().mockResolvedValue(undefined)
    writeJson = vi.fn().mockImplementation(async (data: unknown, ...path: string[]) => {
      if (path[path.length - 1] === 'state.json') persistedStates.push(data as RunStateData)
    })
    readJson = vi.fn().mockImplementation(async () => {
      const last = persistedStates.at(-1)
      return last
        ? (JSON.parse(JSON.stringify(last)) as RunStateData)
        : { state: 'running', checkpoint: { stepId: 'root' } }
    })
    append = vi.fn().mockResolvedValue(undefined)
  },
}))

vi.mock('../../src/engine/cache.js', () => ({
  Cache: class {
    computeKey = vi.fn().mockReturnValue('key')
    has = vi.fn().mockResolvedValue(false)
    get = vi.fn().mockResolvedValue(undefined)
    set = vi.fn().mockResolvedValue(undefined)
  },
}))

const sourceItems = [0, 1, 2]

function sourceEnvelopes(start: number): Array<Envelope<number>> {
  return sourceItems
    .slice(start)
    .map((value) => createExchange(value, { id: `fanout-src-${value}` }))
}

registry.registerSource('fanout-resume-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    for (const env of sourceEnvelopes(0)) yield env
  },
  async *resume(_ctx, cursor: unknown) {
    const from = typeof cursor === 'number' ? cursor : 0
    for (const env of sourceEnvelopes(from)) yield env
  },
}))

registry.registerTarget('fanout-resume-target', (uri) => ({
  uri: uri.raw,
  async open(context) {
    committed = 0
    attempts.push([])
    openContexts.push({
      resumeCursor: context.resumeCursor,
      resumeWrites: context.resumeWrites,
    })
  },
  async write(env: Envelope<unknown>) {
    const current = attempts.at(-1) ?? []
    current.push(itemOf(env) as number)
    if (attempts.length === 1 && current.length === failOnWrite) {
      throw new Error(`target exploded on write ${current.length}`)
    }
    committed += 1
  },
  async close() {},
  async checkpoint() {
    return committed
  },
}))

const globalContext: GlobalContext = {
  project: { name: 'test', root: '/tmp/test-fanout-resume' },
  defaults: {
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run' as const,
    concurrency: 1,
  },
  settings: {},
  env: {},
}

function fanOutPipeline(): Pipeline {
  return {
    id: 'fanout-resume',
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: 'fanout-resume-src://in' } },
      {
        type: 'flatmap',
        config: {
          fn: async (item: unknown) => {
            const base = ((item as number) + 1) * 10
            return [base + 1, base + 2, base + 3]
          },
        },
      },
      { type: 'target', config: { uri: 'fanout-resume-target://out' } },
    ],
  }
}

function lastState(): RunStateData {
  const state = persistedStates.at(-1)
  if (!state) throw new Error('runner persisted no state')
  return state
}

describe('runner fan-out resume', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    persistedStates.length = 0
    attempts.length = 0
    committed = 0
    failOnWrite = 0
  })

  it('resumes at the first source item whose outputs did not all reach the target', async () => {
    // Three writes complete item 0 (11, 12, 13); the fourth (21) fails, so item 1 is incomplete.
    failOnWrite = 4

    await expect(new Runner(fanOutPipeline(), globalContext).start()).rejects.toThrow(
      'target exploded on write 4',
    )

    expect(attempts[0]).toEqual([11, 12, 13, 21])
    // Source items, not target writes: item 0 alone is fully committed.
    expect(lastState().checkpoint.cursor).toBe(1)

    failOnWrite = 0
    await new Runner(fanOutPipeline(), globalContext).resume('run-under-test')

    expect(attempts[1]).toEqual([21, 22, 23, 31, 32, 33])
    // Incremental targets align their staging file to written lines (3), not to the source
    // cursor (1): truncating to the cursor would discard the already-committed 12 and 13.
    expect(openContexts[1]).toEqual({ resumeCursor: 1, resumeWrites: 3 })
    expect(lastState().checkpoint.cursorWrites).toBe(9)
    expect(lastState().state).toBe('done')
    expect(lastState().checkpoint.cursor).toBe(3)
  })
})
