import { describe, expect, it, vi } from 'vitest'
import { createMockHost } from './mock-host'

describe('createMockHost', () => {
  it('answers from the configured data and records the call', async () => {
    const host = createMockHost({
      pipelines: [{ path: 'a.ts', declared: 'a.ts' }],
      runs: [{ id: 'r1', state: 'running' }],
      sources: { 'a.ts': { declared: 'a.ts', path: '/p/a.ts', text: 'definePipeline()' } },
    })

    expect(await host.listPipelines()).toEqual([{ path: 'a.ts', declared: 'a.ts' }])
    expect(await host.listRuns()).toEqual([{ id: 'r1', state: 'running' }])
    expect(await host.getSource('a.ts')).toMatchObject({ text: 'definePipeline()' })
    expect(host.calls.map((call) => call.kind)).toEqual(['listPipelines', 'listRuns', 'getSource'])
  })

  it('streams events only to the matching run subscription', () => {
    const host = createMockHost()
    const first = { onLine: vi.fn(), onStatus: vi.fn() }
    const second = { onLine: vi.fn(), onStatus: vi.fn() }
    host.subscribeEvents('r1', first)
    host.subscribeEvents('r2', second)

    host.emitRunEvent('r1', { raw: '{}', id: 7, event: 'step-done' })

    expect(first.onLine).toHaveBeenCalledWith({ raw: '{}', id: 7, event: 'step-done' })
    expect(second.onLine).not.toHaveBeenCalled()
  })

  it('tracks the stream cursor and closes the subscription', () => {
    const host = createMockHost()
    const stream = host.subscribeEvents('r1', { onLine: vi.fn(), onStatus: vi.fn() })

    host.emitRunEvent('r1', { raw: 'a', id: 3, event: 'message' })
    host.emitRunEvent('r1', { raw: 'b', id: 9, event: 'message' })
    expect(stream.cursor()).toBe(9)

    host.emitRunEvent('r1', { raw: 'c', id: 4, event: 'message' })
    expect(stream.cursor()).toBe(9)

    stream.close()
    expect(stream.status()).toBe('closed')
  })

  it('records notifications, reveals and host state', async () => {
    const host = createMockHost()
    host.notify('saved')
    host.revealLine('a.ts', 12)
    host.setState('graph', { zoom: 2 })

    expect(host.notified).toEqual(['saved'])
    expect(host.revealed).toEqual([{ file: 'a.ts', line: 12 }])
    expect(host.getState<{ zoom: number }>('graph')).toEqual({ zoom: 2 })
    expect(host.calls.map((call) => call.kind)).toEqual([
      'notify',
      'revealLine',
      'setState',
      'getState',
    ])
  })

  it('starts runs with sequential ids or a configured override', async () => {
    const host = createMockHost()
    expect(await host.startRun('a.ts')).toEqual({ runId: 'mock-run-1' })
    expect(await host.startRun('a.ts')).toEqual({ runId: 'mock-run-2' })
    await host.pauseRun('mock-run-1')
    expect(host.calls.at(-1)).toEqual({ kind: 'pauseRun', runId: 'mock-run-1' })
  })
})
