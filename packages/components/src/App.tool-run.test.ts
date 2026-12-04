import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { runTool, startRun } from './lib/api'
import EditorPane from './panes/EditorPane.vue'
import GraphPane from './panes/GraphPane.vue'
import GraphRunDialog from './panes/GraphRunDialog.vue'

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

vi.mock('./lib/chrome-api', () => ({
  fetchInspect: vi.fn().mockResolvedValue({
    runId: 'abcdef12-3456',
    pipelineId: 'demo',
    state: 'done',
    startedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:05.000Z',
    checkpoint: { stepId: 'source', state: 'done' },
    logTail: ['[INFO] start'],
    deadLetters: [],
    files: ['state.json'],
  }),
  runInstall: vi.fn().mockResolvedValue({ ok: true, message: 'Install script completed' }),
}))

vi.mock('./lib/info-api', () => ({
  fetchInfo: vi.fn().mockResolvedValue({ config: { scripts: { install: 'scripts/install.ts' } } }),
}))

vi.mock('./lib/projects-api', () => ({
  PROJECT_HEADER: 'x-mt-project',
  fetchProjects: vi.fn().mockResolvedValue({
    current: { id: 'sample2', name: 'sample2', root: '/samples/sample2', current: true },
    projects: [
      { id: 'sample1', name: 'sample1', root: '/samples/sample1' },
      { id: 'sample2', name: 'sample2', root: '/samples/sample2', current: true },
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
  listRuns: vi.fn().mockResolvedValue([{ id: 'abcdef12-3456', state: 'done' }]),
  listWorkers: vi.fn().mockResolvedValue([]),
  startRun: vi.fn().mockResolvedValue({ runId: 'run-1' }),
  runTool: vi.fn().mockResolvedValue({
    id: 'tool-1',
    toolName: 'upper',
    pipelineId: 'demo',
    output: { id: 'ex-1', variables: [] },
    durationMs: 3,
    logs: [],
  }),
  savePipelineSource: vi.fn().mockResolvedValue({
    declared: 'samples/demo.ts',
    path: '/p/samples/demo.ts',
    text: '',
  }),
  pauseRun: vi.fn().mockResolvedValue(undefined),
  resumeRun: vi.fn().mockResolvedValue(undefined),
  stopRun: vi.fn().mockResolvedValue(undefined),
  fetchRouterCost: vi.fn().mockResolvedValue(null),
  fetchRouterPanel: vi.fn().mockResolvedValue({
    dashboard: {
      today: { calls: 0, totalCost: 0 },
      month: { calls: 0, totalCost: 0 },
      budgetRemaining: 0,
      budgetLimit: 0,
      clientBudgetLimit: null,
    },
    pool: {
      mockMode: false,
      totalKeys: 0,
      activeKeys: 0,
      rateLimitedKeys: 0,
      blockedKeys: 0,
      upstreams: [],
    },
    logs: [],
  }),
}))
// The shell owns the app-wide transport; these tests never open a socket.
vi.mock('./lib/transport/live-runs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/transport/live-runs')>()),
  subscribeLiveRuns: vi.fn(() => () => {}),
  onLiveState: vi.fn(() => () => {}),
  liveTier: vi.fn(() => 'sse'),
  liveState: vi.fn(() => ({
    tier: 'sse',
    since: 0,
    failures: 0,
    lastError: null,
    nextUpgradeAt: null,
    lastEventAt: null,
  })),
  forceLiveTier: vi.fn(),
  retryLiveTransport: vi.fn(),
}))

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('App tool runs', () => {
  it('runs a tool node through /api/tools/run and opens its tool-run tab', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()
    await wrapper.get('button[data-testid="toolbar-toggle-graph"]').trigger('click')
    await flushPromises()

    wrapper
      .findComponent(GraphPane)
      .vm.$emit('run-tool', { pipelineName: 'stats', toolName: 'upper', json: '{"item":"x"}' })
    await flushPromises()

    expect(vi.mocked(runTool)).toHaveBeenCalledWith({
      declared: 'samples/demo.ts',
      toolName: 'upper',
      input: { item: 'x' },
      pipelineName: 'stats',
    })
    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('Tool upper ran in 3ms')
    // Phase 2 lives in the still-open graph drawer; the tool tab is only opened from Details.
    const graph = wrapper.findComponent(GraphPane)
    expect(graph.props('toolRunId')).toBe('tool-1')
    expect(graph.props('toolResult')?.id).toBe('tool-1')
    expect(wrapper.find('[data-testid="tool-run-input"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('opens the tool-run tab from the drawer Details event', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()
    await wrapper.get('button[data-testid="toolbar-toggle-graph"]').trigger('click')
    await flushPromises()

    wrapper.findComponent(GraphPane).vm.$emit('open-tool-run', 'tool-9')
    await flushPromises()

    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tool-run-empty"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('reports a failed tool run as an error toast without opening a tab', async () => {
    vi.mocked(runTool).mockRejectedValueOnce(new Error("Tool 'upper' failed: kaboom"))
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()
    await wrapper.get('button[data-testid="toolbar-toggle-graph"]').trigger('click')
    await flushPromises()

    wrapper.findComponent(GraphPane).vm.$emit('run-tool', { toolName: 'upper', json: '{}' })
    await flushPromises()

    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.attributes('data-severity')).toBe('error')
    expect(toast.text()).toContain("Tool 'upper' failed: kaboom")
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('runs the whole pipeline from the editor CodeLens Run pipe', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    wrapper
      .findComponent(EditorPane)
      .vm.$emit('run-pipeline', { declared: 'samples/demo.ts', pipelineName: 'stats' })
    await flushPromises()

    expect(vi.mocked(startRun)).toHaveBeenCalledWith('samples/demo.ts', { pipelineName: 'stats' })
    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('Run started (stats): run-1')
    wrapper.unmount()
  })

  it('opens the tool input dialog from the editor CodeLens before running it', async () => {
    vi.mocked(runTool).mockClear()
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    wrapper.findComponent(EditorPane).vm.$emit('run-step', {
      declared: 'samples/demo.ts',
      stepIndex: 2,
      pipelineName: 'stats',
      toolName: 'upper',
      kind: 'tool',
      args: [
        { name: 'text', target: 'item', required: true, default: 'hi' },
        { name: 'tag', target: 'variable' },
      ],
    })
    await flushPromises()

    // The drawer opens in the form phase: nothing is invoked before the user submits.
    expect(vi.mocked(runTool)).not.toHaveBeenCalled()
    const dialog = wrapper.findAllComponents(GraphRunDialog).at(-1)
    expect(dialog).toBeDefined()
    expect(wrapper.find('[data-testid="graph-run-dialog"]').exists()).toBe(true)

    dialog?.vm.$emit('run', { args: { text: 'hi', tag: '' } })
    await flushPromises()

    expect(vi.mocked(runTool)).toHaveBeenCalledWith({
      declared: 'samples/demo.ts',
      toolName: 'upper',
      pipelineName: 'stats',
      input: { item: 'hi', meta: {}, variables: [{ name: 'tag', value: '' }] },
    })
    // The result stays in the drawer (which renders the tool-run view).
    expect(wrapper.find('[data-testid="graph-run-dialog-summary"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(true)

    dialog?.vm.$emit('details')
    await flushPromises()
    expect(wrapper.find('[data-testid="graph-run-dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('replays from the editor CodeLens with stopAfter pointing at the step', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    wrapper.findComponent(EditorPane).vm.$emit('replay-step', {
      declared: 'samples/demo.ts',
      pipelineName: 'stats',
      stepIndex: 3,
      kind: 'flatMap',
    })
    await flushPromises()

    expect(vi.mocked(startRun)).toHaveBeenCalledWith('samples/demo.ts', {
      pipelineName: 'stats',
      stopAfter: { stepIndex: 3 },
    })
    wrapper.unmount()
  })
})
