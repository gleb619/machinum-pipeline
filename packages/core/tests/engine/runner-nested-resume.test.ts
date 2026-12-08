import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { createExchange, itemOf } from '../../src/exchange.js'
import type {
  CheckpointNode,
  Envelope,
  GlobalContext,
  Pipeline,
  RunStateData,
} from '../../src/types.js'
import { registry } from '../../src/uri.js'

/**
 * Nested checkpoint bookkeeping (T607): resume reuses the node recorded for an ordinal
 * instead of minting a duplicate, and a nested completion only snapshots the tree once per
 * `runner.persist.every` completions.
 */

const spy = vi.hoisted(() => ({
  states: [] as RunStateData[],
  writes: 0,
  last: null as RunStateData | null,
  lastBytes: 0,
  retain: true,
}))

vi.mock('../../src/store.js', () => ({
  Store: class {
    ensureDir = vi.fn().mockResolvedValue(undefined)
    writeJson = vi.fn().mockImplementation(async (data: unknown, ...path: string[]) => {
      if (path[path.length - 1] !== 'state.json') return
      const state = data as RunStateData
      spy.writes += 1
      spy.last = state
      spy.lastBytes = JSON.stringify(state.checkpoint).length
      if (spy.retain) spy.states.push(state)
    })
    readJson = vi.fn().mockImplementation(async () => {
      const source = spy.last ?? spy.states.at(-1)
      // Round-trip through JSON like a real disk read: the resumed tree is never the
      // object the previous runner still holds.
      return source
        ? (JSON.parse(JSON.stringify(source)) as RunStateData)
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

const resumeItems = [1, 2, 3]
/** Value the gate tool throws on; `0` disables the failure. */
let failOn = 3
const sourceCalls: string[] = []
const written: number[] = []

registry.registerSource('nested-resume-source', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    sourceCalls.push('start')
    for (const value of resumeItems) yield envelope(value)
  },
  async *resume(_ctx, cursor: unknown) {
    sourceCalls.push(`resume:${String(cursor)}`)
    const from = typeof cursor === 'number' ? cursor : 0
    for (const value of resumeItems.slice(from)) yield envelope(value)
  },
}))

function envelope(value: number): Envelope<{ value: number }> {
  return createExchange({ value }, { id: `e${value}`, meta: {}, variables: [] })
}

/** Envelope count of the bulk source; set per test. */
let bulkCount = 0
registry.registerSource('nested-bulk-source', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    for (let value = 0; value < bulkCount; value++) yield envelope(value)
  },
}))

registry.registerTarget('nested-resume-target', (uri) => ({
  uri: uri.raw,
  async open() {},
  async write(env: Envelope<unknown>) {
    written.push((itemOf(env) as { value: number }).value)
  },
  async close() {},
  async checkpoint() {
    return written.length
  },
}))

const bulkTarget = {
  uri: 'nested-bulk-target://out',
  async open() {},
  async write(_env: Envelope<unknown>) {},
  async close() {},
}

function global(root: string, settings: Record<string, unknown> = {}): GlobalContext {
  return {
    project: { name: 'test', root },
    defaults: {
      retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
      onError: 'fail-run' as const,
      concurrency: 1,
    },
    settings,
    env: {},
  }
}

const gate = {
  name: 'nested-resume-gate',
  version: '1.0.0',
  description: 'passes items through, throws on the configured value',
  async invoke(env: Envelope<{ value: number }>) {
    const value = itemOf(env).value
    if (value === failOn) throw new Error(`gate exploded on ${value}`)
    return env
  },
}

function forkPipeline(id: string, child: Pipeline): Pipeline {
  return {
    id,
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: 'nested-resume-source://in' } },
      { type: 'fork', config: { name: 'child', pipeline: child } },
      { type: 'target', config: { uri: 'nested-resume-target://out' } },
    ],
  }
}

function childPipeline(): Pipeline {
  return {
    id: 'nested-child',
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
    onError: 'fail-run',
    steps: [{ type: 'tool', config: { name: 'gate', tool: gate } }],
  }
}

function allNodes(node: CheckpointNode): CheckpointNode[] {
  return [node, ...(node.children ?? []).flatMap(allNodes)]
}

function forkNodes(node: CheckpointNode): CheckpointNode[] {
  return allNodes(node).filter((candidate) => /\/fork-\d+$/.test(candidate.stepId))
}

function ordinal(node: CheckpointNode): string {
  return node.stepId.replace(/^.*\//, '')
}

function lastState(): RunStateData {
  const state = spy.last ?? spy.states.at(-1)
  if (!state) throw new Error('runner persisted no state')
  return state
}

describe('nested resume reuses checkpoint nodes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    spy.states.length = 0
    spy.writes = 0
    spy.last = null
    spy.lastBytes = 0
    spy.retain = true
    failOn = 3
    sourceCalls.length = 0
    written.length = 0
  })

  it('re-enters fork-2 on resume instead of minting a duplicate and keeps the node set stable', async () => {
    const pipeline = forkPipeline('nested-resume', childPipeline())

    await expect(new Runner(pipeline, global('/tmp/test-nested-resume')).start()).rejects.toThrow(
      'gate exploded on 3',
    )

    const failedTree = lastState().checkpoint
    expect(lastState().checkpoint.cursor).toBe(2)
    expect(forkNodes(failedTree).map((node) => [ordinal(node), node.state])).toEqual([
      ['fork-0', 'done'],
      ['fork-1', 'done'],
      ['fork-2', 'failed'],
    ])

    failOn = 0
    sourceCalls.length = 0
    const resumed = new Runner(pipeline, global('/tmp/test-nested-resume'))
    await resumed.resume('run-under-test')

    // The resumed source starts at the committed cursor; the fork ordinal follows it.
    expect(sourceCalls).toEqual(['resume:2'])
    expect(written).toEqual([1, 2, 3])
    expect(lastState().state).toBe('done')

    const doneTree = lastState().checkpoint
    const forks = forkNodes(doneTree)
    expect(forks.map(ordinal)).toEqual(['fork-0', 'fork-1', 'fork-2'])
    expect(forks.every((node) => node.state === 'done')).toBe(true)
    // No interrupted or failed node survives a successful resume.
    expect(allNodes(doneTree).filter((node) => node.state !== 'done')).toEqual([])

    // A second resume of the finished run rejects and adds no nodes.
    const before = spy.writes
    const nodesBefore = allNodes(doneTree).length
    await expect(resumed.resume('run-under-test')).rejects.toThrow(/already done/)
    expect(spy.writes).toBe(before)
    expect(allNodes(lastState().checkpoint)).toHaveLength(nodesBefore)
  })

  it('coalesces nested snapshots: 10k fork envelopes write at most 202 state files', async () => {
    const count = 10_000
    bulkCount = count

    const pipeline: Pipeline = {
      id: 'nested-bulk',
      retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
      onError: 'fail-run',
      steps: [
        { type: 'source', config: { uri: 'nested-bulk-source://in' } },
        // An empty child pipeline is the cheapest possible fork: one envelope in, one out.
        {
          type: 'fork',
          config: {
            name: 'child',
            pipeline: {
              id: 'bulk-child',
              retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
              onError: 'fail-run',
              steps: [],
            },
          },
        },
        { type: 'target', config: { uri: bulkTarget.uri, instance: bulkTarget } },
      ],
    }

    spy.retain = false
    await new Runner(pipeline, global('/tmp/test-nested-bulk')).start()

    const final = lastState()
    const forks = forkNodes(final.checkpoint)
    expect(final.state).toBe('done')
    expect(forks).toHaveLength(count)
    // Default runner.persist.every = 50: 200 target-write snapshots + start + done.
    expect(spy.writes).toBeLessThanOrEqual(202)
    // The snapshot grows with the node count, never with the number of resumes: O(N) bytes.
    expect(spy.lastBytes).toBeLessThanOrEqual(300 * forks.length)
  }, 60_000)
})
