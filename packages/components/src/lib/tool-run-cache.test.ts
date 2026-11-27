import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolRunRequest, ToolRunResult } from './api'
import {
  TOOL_HISTORY_LIMIT,
  TOOL_HISTORY_STORAGE_PREFIX,
  TOOL_RUN_ALIAS_STORAGE_PREFIX,
  TOOL_RUN_STORAGE_PREFIX,
  clearToolRunHistory,
  forgetToolRunAlias,
  readCachedToolRun,
  readToolRunAlias,
  readToolRunRequest,
  rememberToolRun,
  rememberToolRunAlias,
  toolRunHistory,
} from './tool-run-cache'

function request(overrides: Partial<ToolRunRequest> = {}): ToolRunRequest {
  return {
    declared: 'samples/demo.ts',
    toolName: 'upper',
    input: { item: 'hello' },
    ...overrides,
  }
}

function result(id: string, overrides: Partial<ToolRunResult> = {}): ToolRunResult {
  return {
    id,
    toolName: 'upper',
    pipelineId: 'demo',
    output: { item: id },
    durationMs: 3,
    logs: ['[INFO] done'],
    ...overrides,
  }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('tool-run-cache', () => {
  it('round-trips the request, result and timestamp by run id', () => {
    const req = request({ pipelineName: 'stats' })
    const res = result('tool-1')
    const entry = rememberToolRun(req, res)

    expect(entry.id).toBe('tool-1')
    expect(entry.request).toEqual(req)
    expect(entry.result).toEqual(res)
    expect(entry.at).toBeGreaterThan(0)

    expect(readCachedToolRun('tool-1')).toEqual(entry)
    expect(readToolRunRequest('tool-1')).toEqual(req)
    expect(JSON.parse(localStorage.getItem(`${TOOL_RUN_STORAGE_PREFIX}tool-1`) ?? 'null')).toEqual(
      entry,
    )
  })

  it('keeps per-tool history newest-first and dedupes repeated ids', () => {
    rememberToolRun(request(), result('tool-1'))
    rememberToolRun(request(), result('tool-2'))
    rememberToolRun(request(), result('tool-1'))

    expect(toolRunHistory('samples/demo.ts', 'upper').map((run) => run.id)).toEqual([
      'tool-1',
      'tool-2',
    ])
  })

  it('separates history by declared pipeline and tool name', () => {
    rememberToolRun(request(), result('tool-1'))
    rememberToolRun(request({ declared: 'samples/other.ts' }), result('tool-2'))
    rememberToolRun(request({ toolName: 'lower' }), result('tool-3'))

    expect(toolRunHistory('samples/demo.ts', 'upper').map((run) => run.id)).toEqual(['tool-1'])
    expect(toolRunHistory('samples/other.ts', 'upper').map((run) => run.id)).toEqual(['tool-2'])
    expect(toolRunHistory('samples/demo.ts', 'lower').map((run) => run.id)).toEqual(['tool-3'])
  })

  it(`caps history at ${TOOL_HISTORY_LIMIT} entries, dropping the oldest`, () => {
    for (let i = 0; i < TOOL_HISTORY_LIMIT + 5; i += 1) {
      rememberToolRun(request(), result(`tool-${i}`))
    }

    const history = toolRunHistory('samples/demo.ts', 'upper')
    expect(history).toHaveLength(TOOL_HISTORY_LIMIT)
    expect(history[0]?.id).toBe(`tool-${TOOL_HISTORY_LIMIT + 4}`)
    expect(history.at(-1)?.id).toBe('tool-5')
  })

  it('ignores and removes corrupt per-run entries', () => {
    localStorage.setItem(`${TOOL_RUN_STORAGE_PREFIX}bad-json`, 'not json')
    localStorage.setItem(
      `${TOOL_RUN_STORAGE_PREFIX}bad-shape`,
      JSON.stringify({ id: 'bad-shape', request: {} }),
    )

    expect(readCachedToolRun('bad-json')).toBeNull()
    expect(readCachedToolRun('bad-shape')).toBeNull()
    expect(localStorage.getItem(`${TOOL_RUN_STORAGE_PREFIX}bad-json`)).toBeNull()
    expect(localStorage.getItem(`${TOOL_RUN_STORAGE_PREFIX}bad-shape`)).toBeNull()
  })

  it('ignores unknown ids without writing anything', () => {
    expect(readCachedToolRun('missing')).toBeNull()
    expect(readCachedToolRun(null)).toBeNull()
    expect(readToolRunRequest(undefined)).toBeNull()
  })

  it('prunes history ids whose per-run entry is gone', () => {
    rememberToolRun(request(), result('tool-1'))
    const key = `${TOOL_HISTORY_STORAGE_PREFIX}samples/demo.ts::upper`
    localStorage.setItem(key, JSON.stringify(['missing', 'tool-1']))

    expect(toolRunHistory('samples/demo.ts', 'upper').map((run) => run.id)).toEqual(['tool-1'])
    expect(JSON.parse(localStorage.getItem(key) ?? '[]')).toEqual(['tool-1'])
  })

  it('drops a corrupt history payload instead of throwing', () => {
    const key = `${TOOL_HISTORY_STORAGE_PREFIX}samples/demo.ts::upper`
    localStorage.setItem(key, '{"not":"an array"}')

    expect(toolRunHistory('samples/demo.ts', 'upper')).toEqual([])
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('clears the history list but keeps per-run entries for open tabs', () => {
    rememberToolRun(request(), result('tool-1'))
    clearToolRunHistory('samples/demo.ts', 'upper')

    expect(toolRunHistory('samples/demo.ts', 'upper')).toEqual([])
    expect(readToolRunRequest('tool-1')).not.toBeNull()
  })

  it('is a no-op when localStorage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined)

    expect(() => rememberToolRun(request(), result('tool-1'))).not.toThrow()
    expect(readCachedToolRun('tool-1')).toBeNull()
    expect(toolRunHistory('samples/demo.ts', 'upper')).toEqual([])
    expect(() => clearToolRunHistory('samples/demo.ts', 'upper')).not.toThrow()
  })

  it('resolves a refreshed stale id through one alias hop, including its request', () => {
    const req = request()
    rememberToolRun(req, result('tool-new'))

    expect(rememberToolRunAlias('tool-old', 'tool-new')).toBe(true)
    expect(readToolRunAlias('tool-old')).toBe('tool-new')
    expect(readCachedToolRun('tool-old')?.id).toBe('tool-new')
    expect(readToolRunRequest('tool-old')).toEqual(req)
    // The old id itself was never a run, so it does not pollute the history.
    expect(toolRunHistory('samples/demo.ts', 'upper').map((run) => run.id)).toEqual(['tool-new'])
  })

  it('follows exactly one alias hop and ignores chains', () => {
    rememberToolRun(request(), result('tool-new'))
    localStorage.setItem(`${TOOL_RUN_ALIAS_STORAGE_PREFIX}tool-mid`, JSON.stringify('tool-new'))
    localStorage.setItem(`${TOOL_RUN_ALIAS_STORAGE_PREFIX}tool-old`, JSON.stringify('tool-mid'))

    expect(readCachedToolRun('tool-mid')?.id).toBe('tool-new')
    // `tool-old` would need a second hop, so it stays unresolved.
    expect(readCachedToolRun('tool-old')).toBeNull()
  })

  it('refuses to alias to a missing run or to itself', () => {
    expect(rememberToolRunAlias('tool-old', 'tool-missing')).toBe(false)
    expect(readToolRunAlias('tool-old')).toBeNull()

    rememberToolRun(request(), result('tool-new'))
    expect(rememberToolRunAlias('tool-new', 'tool-new')).toBe(false)
    expect(readToolRunAlias('tool-new')).toBeNull()
    expect(rememberToolRunAlias(null, 'tool-new')).toBe(false)
    expect(rememberToolRunAlias('tool-new', undefined)).toBe(false)
  })

  it('drops a corrupt alias instead of throwing and can forget a valid one', () => {
    localStorage.setItem(`${TOOL_RUN_ALIAS_STORAGE_PREFIX}broken`, '{"not":"a string"}')
    expect(readToolRunAlias('broken')).toBeNull()
    expect(localStorage.getItem(`${TOOL_RUN_ALIAS_STORAGE_PREFIX}broken`)).toBeNull()

    rememberToolRun(request(), result('tool-new'))
    rememberToolRunAlias('tool-old', 'tool-new')
    forgetToolRunAlias('tool-old')
    expect(readToolRunAlias('tool-old')).toBeNull()
    expect(readCachedToolRun('tool-old')).toBeNull()
  })

  it('is a no-op for aliases when localStorage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined)

    expect(rememberToolRunAlias('tool-old', 'tool-new')).toBe(false)
    expect(readToolRunAlias('tool-old')).toBeNull()
    expect(() => forgetToolRunAlias('tool-old')).not.toThrow()
  })
})
