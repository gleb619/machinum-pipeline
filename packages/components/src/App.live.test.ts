import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { listRuns } from './lib/api'
import { type LiveRun, onLiveState, subscribeLiveRuns } from './lib/transport/live-runs'

vi.mock('./graph/api', () => ({
  fetchPipelineGraph: vi.fn().mockResolvedValue({
    declared: 'samples/demo.ts',
    pipelines: [
      {
        name: 'demo',
        nodes: [{ id: 'source', kind: 'source', name: 'source', step: '', loc: { line: 1 } }],
        edges: [],
      },
    ],
  }),
}))

vi.mock('./lib/api', () => ({
  RUN_LOG_LEVELS: ['debug', 'info', 'warn', 'error', 'silent'],
  readRunLogLevel: vi.fn().mockReturnValue(null),
  writeRunLogLevel: vi.fn(),
  listPipelines: vi
    .fn()
    .mockResolvedValue([{ path: 'samples/demo.ts', declared: 'samples/demo.ts' }]),
  listRuns: vi.fn().mockResolvedValue([{ id: 'abcdef12-3456', state: 'running' }]),
  listWorkers: vi.fn().mockResolvedValue([]),
  startRun: vi.fn().mockResolvedValue({ runId: 'run-1' }),
  savePipelineSource: vi.fn().mockResolvedValue({
    declared: 'samples/demo.ts',
    path: '/p/samples/demo.ts',
    text: '',
  }),
  pauseRun: vi.fn().mockResolvedValue(undefined),
  resumeRun: vi.fn().mockResolvedValue(undefined),
  stopRun: vi.fn().mockResolvedValue(undefined),
  fetchRouterCost: vi.fn().mockResolvedValue(null),
  fetchRouterPanel: vi.fn().mockResolvedValue(null),
}))

// T464: the shell owns the sidebar rows and subscribes to the shared `runs` topic itself.
vi.mock('./lib/transport/live-runs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/transport/live-runs')>()),
  subscribeLiveRuns: vi.fn(),
  onLiveState: vi.fn(),
  liveTier: vi.fn(() => 'sse'),
}))

// jsdom has no ResizeObserver; Vue Flow creates one as soon as a graph pane mounts.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
}

/** Snapshots pushed by the fake transport into the mounted shell. */
const liveSinks: Array<(runs: LiveRun[]) => void> = []
const listRunsMock = vi.mocked(listRuns)

/** Deliver a snapshot to every subscriber, like the one shared transport does. */
function emit(runs: LiveRun[]): void {
  for (const sink of [...liveSinks]) sink(runs)
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/#/runs')
  listRunsMock.mockResolvedValue([{ id: 'abcdef12-3456', state: 'running' }])
  liveSinks.length = 0
  vi.mocked(subscribeLiveRuns).mockImplementation((sink: (runs: LiveRun[]) => void) => {
    liveSinks.push(sink)
    return () => {
      const at = liveSinks.indexOf(sink)
      if (at >= 0) liveSinks.splice(at, 1)
    }
  })
  vi.mocked(onLiveState).mockReturnValue(() => {})
})

afterEach(() => {
  vi.clearAllMocks()
  window.history.replaceState(null, '', '/')
})

describe('App shell live runs (T464)', () => {
  it('moves the sidebar list and count with a pushed snapshot, no reload', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const count = (): string => wrapper.get('[data-testid="sidebar-runs-count"]').text()
    expect(wrapper.findAll('[data-testid^="sidebar-run-"]')).toHaveLength(1)
    expect(count()).toBe('1 run')

    emit([
      { id: 'new-run-1', state: 'running', started: '2026-01-01T00:00:00.000Z', rev: 'a' },
      { id: 'abcdef12-3456', state: 'done', rev: 'b' },
    ])
    await flushPromises()

    expect(wrapper.findAll('[data-testid^="sidebar-run-"]')).toHaveLength(2)
    expect(wrapper.find('[data-testid="sidebar-run-new-run-1"]').exists()).toBe(true)
    expect(count()).toBe('2 runs')
    expect(wrapper.get('[data-testid="sidebar-runs-list"]').text()).toContain('new-run-1')
    wrapper.unmount()
  })

  it('keeps the display label of a known run when a snapshot updates its state', async () => {
    listRunsMock.mockResolvedValue([
      { id: 'abcdef12-3456', state: 'running', pipelineName: 'pipe01-beginning.ts' },
    ])
    const wrapper = mount(App)
    await flushPromises()
    expect(wrapper.get('[data-testid="run-pipeline-name"]').text()).toBe('pipe01-beginning.ts')

    emit([{ id: 'abcdef12-3456', state: 'done', rev: 'a' }])
    await flushPromises()

    expect(wrapper.get('[data-testid="run-row-abcdef12-3456"]').text()).toContain('DONE')
    expect(wrapper.get('[data-testid="run-pipeline-name"]').text()).toBe('pipe01-beginning.ts')
    wrapper.unmount()
  })

  it('unsubscribes on unmount and never doubles the subscription on remount', async () => {
    const first = mount(App)
    await flushPromises()
    const subscribed = liveSinks.length
    expect(subscribed).toBeGreaterThanOrEqual(1)

    first.unmount()
    expect(liveSinks).toHaveLength(0)

    const second = mount(App)
    await flushPromises()
    expect(liveSinks).toHaveLength(subscribed)
    second.unmount()
    expect(liveSinks).toHaveLength(0)
  })
})
