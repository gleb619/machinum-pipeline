import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { createExchange, itemOf, withItem } from '../../src/exchange.js'
import type {
  Envelope,
  GlobalContext,
  Pipeline,
  RunStateData,
  Splitter,
  Tool,
} from '../../src/types.js'
import { registry } from '../../src/uri.js'

/**
 * Property: after a target failure and a resume, no source item is lost (T601).
 *
 * 1,000 seeded random pipelines built from `flatmap`, parallel `fork`, `split` and tumbling
 * `batch`. Each case calibrates the exact write sequence with a clean run, then fails the first
 * attempt at a random write and resumes. The cursor may pass a source item only when every output
 * derived from it reached the target, so resume re-derives exactly the items from the cursor on:
 * the union of both attempts covers every expected output, and no fully committed item is
 * written again.
 */

const persistedStates: RunStateData[] = []
/** Payload tokens of every write, per attempt; a batch write contributes all its members. */
const attempts: string[][][] = []
/** Source entry points: `start` or `resume:<cursor>`. */
const sourceCalls: string[] = []
/** 1-based write number the target throws on; 0 disables the failure. */
let failOnWrite = 0
let committed = 0
/** Source payloads of the case under test. */
let caseItems: string[] = []

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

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

function sourceEnvelopes(start: number): Array<Envelope<string>> {
  return caseItems
    .slice(start)
    .map((value) => createExchange(value, { id: `prop-src-${value}`, meta: {}, variables: [] }))
}

registry.registerSource('fanout-prop-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    sourceCalls.push('start')
    for (const env of sourceEnvelopes(0)) yield env
  },
  async *resume(_ctx, cursor: unknown) {
    sourceCalls.push(`resume:${String(cursor)}`)
    const from = typeof cursor === 'number' ? cursor : 0
    for (const env of sourceEnvelopes(from)) yield env
  },
}))

/** Every payload string a write carries; a batch package carries its members. */
function tokensOf(item: unknown): string[] {
  if (Array.isArray(item)) return item.flatMap(tokensOf)
  return [String(item)]
}

registry.registerTarget('fanout-prop-target', (uri) => ({
  uri: uri.raw,
  async open() {
    committed = 0
    attempts.push([])
  },
  async write(env: Envelope<unknown>) {
    const current = attempts.at(-1) ?? []
    current.push(tokensOf(itemOf(env)))
    if (current.length === failOnWrite) throw new Error(`target exploded on write ${failOnWrite}`)
    committed += 1
  },
  async close() {},
  async checkpoint() {
    return committed
  },
}))

const globalContext: GlobalContext = {
  project: { name: 'test', root: '/tmp/test-fanout-property' },
  defaults: { retry: defaultRetry, onError: 'fail-run' as const, concurrency: 1 },
  settings: {},
  env: {},
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pickIndex(rng: () => number, length: number): number {
  return Math.floor(rng() * length)
}

function identityTool(name: string): Tool<unknown, unknown> {
  return {
    name,
    version: '1.0.0',
    description: 'passes the envelope through',
    invoke: async (env) => env,
  }
}

function branchPipeline(branchIndex: number): Pipeline {
  const name = `branch-${branchIndex}`
  const tag = `.b${branchIndex}`
  return {
    id: name,
    retry: defaultRetry,
    onError: 'fail-run',
    steps: [
      {
        type: 'tool',
        config: {
          name,
          concurrency: '1',
          tool: {
            name,
            version: '1.0.0',
            description: 'tags the payload with its branch',
            invoke: async (env) => withItem(env, `${itemOf(env)}${tag}`),
          } satisfies Tool<unknown, unknown>,
        },
      },
    ],
  }
}

function splitStep(): Pipeline['steps'][number] {
  const splitter: Splitter<unknown> = {
    name: 'fanout-prop-split',
    split: async (env) => [`${itemOf(env)}.c0`, `${itemOf(env)}.c1`],
  }
  return {
    type: 'split',
    config: {
      splitter,
      splitterType: 'fanout-prop-split://',
      pipeline: {
        id: 'fanout-prop-split-child',
        retry: defaultRetry,
        onError: 'fail-run',
        steps: [
          { type: 'tool', config: { name: 'split-child', tool: identityTool('split-child') } },
        ],
      },
    },
  }
}

function randomTransforms(rng: () => number): Pipeline['steps'] {
  const steps: Pipeline['steps'] = []
  const length = 1 + pickIndex(rng, 3)
  for (let index = 0; index < length; index++) {
    const kind = pickIndex(rng, 4)
    if (kind === 0) {
      const count = 1 + pickIndex(rng, 3)
      steps.push({
        type: 'flatmap',
        config: {
          fn: async (item: unknown) =>
            Array.from({ length: count }, (_, output) => `${String(item)}.f${output}`),
        },
      })
      continue
    }
    if (kind === 1) {
      const branchCount = 1 + pickIndex(rng, 2)
      const branches = Array.from({ length: branchCount }, (_, branch) => branchPipeline(branch))
      steps.push({
        type: 'fork',
        config: { name: 'fanout-prop-fork', pipelines: branches, parallel: true },
      })
      continue
    }
    if (kind === 2) {
      steps.push(splitStep())
      continue
    }
    // Tumbling batch: it groups every later output, so it closes the chain.
    steps.push({ type: 'batch', config: { size: 2 + pickIndex(rng, 2) } })
    break
  }
  return steps
}

function randomPipeline(rng: () => number): { pipeline: Pipeline; itemCount: number } {
  const itemCount = 2 + pickIndex(rng, 3)
  return {
    itemCount,
    pipeline: {
      id: 'fanout-prop',
      retry: defaultRetry,
      onError: 'fail-run',
      steps: [
        { type: 'source', config: { uri: 'fanout-prop-src://in' } },
        ...randomTransforms(rng),
        { type: 'target', config: { uri: 'fanout-prop-target://out' } },
      ],
    },
  }
}

function itemOrdinal(token: string): number {
  const match = /^s(\d+)/.exec(token)
  if (!match?.[1]) throw new Error(`unattributable token: ${token}`)
  return Number(match[1])
}

function lastState(): RunStateData {
  const state = persistedStates.at(-1)
  if (!state) throw new Error('runner persisted no state')
  return state
}

function resetRun(): void {
  persistedStates.length = 0
  attempts.length = 0
  sourceCalls.length = 0
  committed = 0
  failOnWrite = 0
}

describe('runner fan-out resume property', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loses no source item across 1,000 random fan-out pipelines with one failure', async () => {
    const failures: string[] = []
    const CASES = 1_000

    for (let seed = 1; seed <= CASES; seed++) {
      const rng = mulberry32(seed)
      const { pipeline, itemCount } = randomPipeline(rng)
      caseItems = Array.from({ length: itemCount }, (_, index) => `s${index}`)
      const context = { seed, expected: '', failed: '', resumed: '' }
      try {
        resetRun()
        await new Runner(pipeline, globalContext).start()
        const expectedWrites = attempts[0] ?? []
        const expected = expectedWrites.flat()
        context.expected = JSON.stringify(expectedWrites)
        if (expectedWrites.length === 0) throw new Error('clean run wrote nothing')

        const writeToFail = 1 + pickIndex(rng, expectedWrites.length)
        resetRun()
        failOnWrite = writeToFail
        await new Runner(pipeline, globalContext).start().then(
          () => {
            throw new Error('the injected failure never fired')
          },
          () => undefined,
        )
        context.failed = JSON.stringify(attempts[0])
        const cursor = lastState().checkpoint.cursor

        // The last write index (0-based) that carried each item; items whose writes all
        // succeeded form a prefix, and the cursor must stop right after that prefix.
        const lastWriteOfItem = new Map<number, number>()
        expectedWrites.forEach((tokens, writeIndex) => {
          for (const token of tokens) lastWriteOfItem.set(itemOrdinal(token), writeIndex)
        })
        let completePrefix = 0
        while (completePrefix < itemCount) {
          const last = lastWriteOfItem.get(completePrefix)
          if (last === undefined || last > writeToFail - 2) break
          completePrefix += 1
        }
        if (cursor !== completePrefix) {
          throw new Error(
            `cursor ${String(cursor)} != ${completePrefix} fully committed items (failed write ${writeToFail})`,
          )
        }

        attempts.length = 0
        failOnWrite = 0
        await new Runner(pipeline, globalContext).resume('run-under-test')
        context.resumed = JSON.stringify(attempts[0])
        if (sourceCalls.at(-1) !== `resume:${completePrefix}`) {
          throw new Error(
            `source resumed at ${String(sourceCalls.at(-1))}, expected ${completePrefix}`,
          )
        }

        const firstAttemptTokens = (JSON.parse(context.failed) as string[][]).flat()
        const resumedTokens = (attempts[0] ?? []).flat()
        const expectedSet = new Set(expected)
        const covered = new Set([...firstAttemptTokens, ...resumedTokens])
        for (const token of expected) {
          if (!covered.has(token)) throw new Error(`lost output: ${token}`)
        }
        for (const token of resumedTokens) {
          if (!expectedSet.has(token)) throw new Error(`invented output: ${token}`)
          if (itemOrdinal(token) < completePrefix) {
            throw new Error(`rewrote committed item ${itemOrdinal(token)} (${token})`)
          }
        }
        if (lastState().state !== 'done') throw new Error('resumed run did not finish')
        if (lastState().checkpoint.cursor !== itemCount) {
          throw new Error('final cursor does not cover every source item')
        }
      } catch (error) {
        failures.push(`${context.seed}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    expect(failures.slice(0, 10)).toEqual([])
  }, 120_000)
})
