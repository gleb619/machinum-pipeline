import { flushPromises, mount } from '@vue/test-utils'
import { Pane } from 'splitpanes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { runTool, startRun } from './lib/api'
import { fetchInspect, runInstall } from './lib/chrome-api'
import { readToolRunRequest } from './lib/tool-run-cache'
import { forceLiveTier, liveState, onLiveState } from './lib/transport/live-runs'
import EditorPane from './panes/EditorPane.vue'
import GraphPane from './panes/GraphPane.vue'
import GraphRunDialog from './panes/GraphRunDialog.vue'
import { idleLiveState } from './shell/transport-status'
import ToolRunView from './views/ToolRunView.vue'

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

function tabTitles(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper
    .findAll('[aria-label="Workspace tabs"] [role="tab"]')
    .map((tab) => tab.text().replace('×', '').replace(/\s+/g, ' ').trim())
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('App transport status', () => {
  afterEach(() => {
    vi.mocked(liveState).mockReturnValue(idleLiveState())
    document.body.innerHTML = ''
  })

  it('shows the empty status text without a run', async () => {
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('footer').text()).toContain('No run selected.')
    wrapper.unmount()
  })

  it('draws the connection segment as the modal trigger', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const sse = wrapper.get('[data-testid="status-sse"]')
    expect(sse.element.tagName.toLowerCase()).toBe('button')
    expect(sse.attributes('aria-haspopup')).toBe('dialog')
    expect(sse.attributes('aria-expanded')).toBe('false')
    expect(sse.text()).toContain('sse live')
    expect(onLiveState).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shows the transport tier from the live feed', async () => {
    vi.mocked(liveState).mockReturnValue({ ...idleLiveState(), tier: 'poll', failures: 1 })
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('[data-testid="status-sse"]').text()).toContain('polling')
    wrapper.unmount()
  })

  it('opens the transport modal from the status bar and closes it on Escape', async () => {
    vi.mocked(liveState).mockReturnValue({
      ...idleLiveState(),
      tier: 'poll',
      lastError: 'sse: HTTP 502',
    })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const wrapper = mount(App, { attachTo: host })
    await flushPromises()

    await wrapper.get('[data-testid="status-sse"]').trigger('click')
    expect(wrapper.get('[data-testid="status-sse"]').attributes('aria-expanded')).toBe('true')
    const modal = document.querySelector('[data-testid="status-sse-modal"]')
    expect(modal).not.toBeNull()
    expect(modal?.textContent).toContain('sse: HTTP 502')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(document.querySelector('[data-testid="status-sse-modal"]')).toBeNull()
    expect(document.activeElement).toBe(host.querySelector('[data-testid="status-sse"]'))
    wrapper.unmount()
    host.remove()
  })

  it('routes the force button to the shared transport', async () => {
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="status-sse"]').trigger('click')
    document
      .querySelector('[data-testid="status-sse-modal-force-poll"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(forceLiveTier).toHaveBeenCalledWith('poll')
    wrapper.unmount()
  })
})

describe('App tool cache', () => {
  it('hands a tool-run tab its id and the request that produced the result', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()
    await wrapper.get('button[data-testid="toolbar-toggle-graph"]').trigger('click')
    await flushPromises()

    wrapper
      .findComponent(GraphPane)
      .vm.$emit('run-tool', { pipelineName: 'stats', toolName: 'upper', json: '{"item":"x"}' })
    await flushPromises()
    wrapper.findComponent(GraphPane).vm.$emit('open-tool-run', 'tool-1')
    await flushPromises()

    const view = wrapper.findComponent(ToolRunView)
    expect(view.props('toolRunId')).toBe('tool-1')
    expect(view.props('request')).toEqual({
      declared: 'samples/demo.ts',
      pipelineName: 'stats',
      toolName: 'upper',
      input: { item: 'x' },
    })
    // The same request is persisted, so the tab survives a reload.
    expect(readToolRunRequest('tool-1')).toEqual(view.props('request'))
    wrapper.unmount()
  })
})
