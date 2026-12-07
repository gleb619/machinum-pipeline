import { flushPromises, mount } from '@vue/test-utils'
import { Pane } from 'splitpanes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import {
  type StartRunResult,
  listPipelines,
  listRuns,
  pauseRun,
  runTool,
  startRun,
  stopRun,
} from './lib/api'
import { BUTTONS } from './lib/contract'
import { useNotifications } from './lib/notifications'
import EditorPane from './panes/EditorPane.vue'
import GraphPane from './panes/GraphPane.vue'
import { idleLiveState } from './shell/transport-status'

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
  fsTree: vi.fn().mockResolvedValue({ path: '', entries: [], truncated: false }),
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
  runTool: vi.fn().mockResolvedValue({
    id: 'tool-1',
    toolName: 'word-counter',
    pipelineId: 'demo',
    durationMs: 3,
    inputBytes: 10,
    outputBytes: 20,
    logCount: 0,
    logs: [],
    output: { item: null, meta: {}, variables: [] },
  }),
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
  liveState: vi.fn(() => idleLiveState()),
  forceLiveTier: vi.fn(),
  retryLiveTransport: vi.fn(),
}))

// jsdom has no ResizeObserver; Vue Flow creates one as soon as a graph pane mounts.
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

function activeTitle(wrapper: ReturnType<typeof mount>): string {
  const active = wrapper.find('[aria-label="Workspace tabs"] [role="tab"][aria-selected="true"]')
  return active.text().replace('×', '').replace(/\s+/g, ' ').trim()
}

/**
 * `ExplainPanel` is an async chunk and since T469 it mounts only while `explainOpen` is set, so its
 * dynamic import starts at the action under test. vite-node needs several event-loop turns to
 * resolve one import, which a single `flushPromises` does not cover.
 */
async function waitForPane(wrapper: ReturnType<typeof mount>, testId: string): Promise<void> {
  for (let turn = 0; turn < 200; turn++) {
    await flushPromises()
    if (wrapper.find(`[data-testid="${testId}"]`).exists()) return
    await new Promise<void>((resolve) => setTimeout(resolve, 1))
  }
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('App shell actions', () => {
  it('re-asserts the route panel after settings hydration on cold load', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === '/api/ui/settings') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ui: { sidebar: { collapsed: false, panel: 'runs' } } }),
        } as Response)
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`))
    }) as unknown as typeof fetch

    try {
      // Cold load: the built-in panel is already `pipelines`, while the server persists `runs`.
      window.history.replaceState(null, '', '/#/pipelines')
      const wrapper = mount(App)
      await flushPromises()

      expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(false)
      wrapper.unmount()
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('opens the run drawer skeleton before the replay start request resolves', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    let resolveStart: (value: { runId: string }) => void = () => {}
    vi.mocked(startRun).mockReturnValueOnce(
      new Promise<{ runId: string }>((resolve) => {
        resolveStart = resolve
      }),
    )
    const wrapper = mount(App)
    await flushPromises()

    wrapper.findComponent(EditorPane).vm.$emit('replay-step', {
      declared: 'samples/demo.ts',
      stepIndex: 2,
    })
    await flushPromises()

    expect(vi.mocked(startRun)).toHaveBeenCalledWith('samples/demo.ts', {
      stopAfter: { stepIndex: 2 },
    })
    // The skeleton is already on screen while `startRun` is still in flight.
    expect(wrapper.find('[data-testid="run-drawer-loading"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="run-drawer-pending"]').text()).toContain('Starting run')
    expect(wrapper.get('[aria-label="Run"]').attributes('data-phase')).toBe('pending')

    resolveStart({ runId: 'run-1' })
    await flushPromises()

    expect(wrapper.get('[aria-label="Run run-1"]').attributes('data-phase')).not.toBe('pending')
    expect(wrapper.find('[data-testid="run-drawer-pending"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the drawer skeleton before a process start resolves and follows the first id', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    let resolveStart: (value: StartRunResult) => void = () => {}
    vi.mocked(startRun).mockReturnValueOnce(
      new Promise<StartRunResult>((resolve) => {
        resolveStart = resolve
      }),
    )
    const notifications = useNotifications()
    const before = notifications.notifications.length
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
    await flushPromises()

    // The skeleton is up while the start POST is still unresolved.
    expect(wrapper.find('[data-testid="run-drawer-loading"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="run-drawer-pending"]').text()).toContain('Starting run')
    expect(wrapper.get('[role="dialog"][aria-label="Run"]').attributes('data-phase')).toBe(
      'pending',
    )

    const firstRunId = 'dac5ffcf-20261127-blue-khec'
    const runIds = [
      firstRunId,
      'dac5ffcf-20261127-red-abcd',
      'dac5ffcf-20261127-green-efgh',
      'dac5ffcf-20261127-yellow-ijkl',
    ]
    resolveStart({ runId: firstRunId, runIds, family: 'dac5ffcf' })
    await flushPromises()

    // Opening the started run is the handle call (T469), so the drawer's own header names it.
    expect(wrapper.get('[aria-label="Run dac5ffcf"]').attributes('data-phase')).not.toBe('pending')
    expect(wrapper.find('[data-testid="run-drawer-pending"]').exists()).toBe(false)

    // First two extras only: the third extra never gets a tab.
    expect(
      wrapper.find('[data-testid="tabstrip-tab-run-dac5ffcf-20261127-green-efgh"]').exists(),
    ).toBe(true)
    expect(
      wrapper.find('[data-testid="tabstrip-tab-run-dac5ffcf-20261127-yellow-ijkl"]').exists(),
    ).toBe(false)

    const added = notifications.notifications.slice(0, notifications.notifications.length - before)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({
      severity: 'success',
      title: 'Run started: 4 pipelines',
      message: 'dac5ffcf · 4 runs',
      source: 'run',
    })
    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('Run started: 4 pipelines')
    wrapper.unmount()
  })

  it('opens the drawer skeleton before the run-tab re-run inspects the old run', async () => {
    vi.mocked(listRuns).mockResolvedValueOnce([
      { id: 'old-run', state: 'done', pipelineFile: 'samples/demo.ts' },
    ])
    let rejectInspect: (reason?: unknown) => void = () => {}
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/inspect')) {
        return new Promise<Response>((_, reject) => {
          rejectInspect = reject
        })
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`))
    }) as unknown as typeof fetch

    try {
      window.history.replaceState(null, '', '/#/runs/old-run')
      const wrapper = mount(App)
      await flushPromises()

      await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
      await flushPromises()

      // `fetchInspect` is still pending, yet the skeleton is already up.
      expect(wrapper.find('[data-testid="run-drawer-loading"]').exists()).toBe(true)
      expect(wrapper.get('[data-testid="run-drawer-pending"]').text()).toContain('Starting run')

      rejectInspect(new Error('inspect down'))
      await flushPromises()

      // The inspect failure falls back to the whole module instead of freezing the drawer.
      expect(vi.mocked(startRun)).toHaveBeenCalledWith('samples/demo.ts', {})
      // The drawer is open for the started run now (T469), not the eager skeleton.
      const stillPending = wrapper.find('[data-testid="run-drawer-pending"]')
      expect(stillPending.exists() ? stillPending.text() : '').not.toContain('Starting run')
      wrapper.unmount()
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('opens the tool run sheet in form phase before invoking the tool', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    wrapper.findComponent(EditorPane).vm.$emit('run-step', {
      declared: 'samples/demo.ts',
      stepIndex: 1,
      toolName: 'word-counter',
      args: [{ name: 'lang', target: 'meta', default: 'en' }],
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('form')
    expect(vi.mocked(runTool)).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="graph-run-arg-lang"]').setValue('de')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    await flushPromises()

    expect(vi.mocked(runTool)).toHaveBeenCalledWith({
      declared: 'samples/demo.ts',
      toolName: 'word-counter',
      input: { item: null, meta: { lang: 'de' }, variables: [] },
    })
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('result')
    wrapper.unmount()
  })

  it('persists the editor hints toggle and forwards it to the header and pane', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.findComponent(EditorPane).props('showHints')).toBe(true)

    await wrapper.get('[data-testid="editor-hints-toggle"]').trigger('click')
    await flushPromises()

    const saved = JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}') as {
      editor?: { showHints?: boolean }
    }
    expect(saved.editor?.showHints).toBe(false)
    expect(wrapper.findComponent(EditorPane).props('showHints')).toBe(false)
    wrapper.unmount()
  })

  it('explains only up to the step clicked in the editor, then resets to the full model', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    wrapper.findComponent(EditorPane).vm.$emit('explain-target', {
      declared: 'samples/demo.ts',
      stepIndex: 2,
    })
    await waitForPane(wrapper, 'explain-panel')

    expect(wrapper.find('[data-testid="explain-panel"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="explain-scope"]').text()).toContain('up to step 2')

    // The header Explain button is the full-model toggle: it must drop the scoped target.
    await wrapper.get('[data-testid="explain-button"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="explain-button"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="explain-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="explain-scope"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('explains up to a graph step from the flow action', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('button[data-testid="mode-flow"]').trigger('click')
    await flushPromises()

    wrapper.findComponent(GraphPane).vm.$emit('explain-target', { stepIndex: 3 })
    await waitForPane(wrapper, 'explain-panel')

    expect(wrapper.find('[data-testid="explain-panel"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="explain-scope"]').text()).toContain('up to step 3')
    wrapper.unmount()
  })

  it('canonicalises an in-page hash change without opening a duplicate tab', async () => {
    const wrapper = mount(App)
    await flushPromises()

    window.history.replaceState(null, '', '/#/p/samples%2Fdemo.ts')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await flushPromises()

    expect(window.location.hash).toBe('#/p/samples/demo.ts')
    expect(tabTitles(wrapper).filter((title) => title === 'demo.ts')).toHaveLength(1)
    wrapper.unmount()
  })

  it('re-runs a tool from the toolbar using its cached request', async () => {
    const request = {
      declared: 'samples/demo.ts',
      toolName: 'upper',
      pipelineName: 'stats',
      input: { item: 'x' },
    }
    const result = {
      id: 'tool-old',
      toolName: 'upper',
      pipelineId: 'stats',
      durationMs: 1,
      inputBytes: 1,
      outputBytes: 1,
      logCount: 0,
      logs: [],
      output: { item: 'X', meta: {}, variables: [] },
    }
    window.localStorage.setItem(
      'mt-tool-run:tool-old',
      JSON.stringify({ id: 'tool-old', request, result, at: 1 }),
    )
    window.history.replaceState(null, '', '/#/tool-runs/tool-old')
    const wrapper = mount(App)
    await flushPromises()

    const button = wrapper.get('button[data-testid="toolbar-run"]')
    expect(button.text()).toBe('Rerun')
    expect(button.attributes('data-run-mode')).toBe('tool-rerun')

    await button.trigger('click')
    await flushPromises()

    expect(vi.mocked(runTool)).toHaveBeenCalledWith(request)
    expect(tabTitles(wrapper)).toContain('tool 1')
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('explains a missing cached tool request instead of re-running it', async () => {
    window.history.replaceState(null, '', '/#/tool-runs/tool-missing')
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
    await flushPromises()

    expect(vi.mocked(runTool)).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain(
      'No saved request for this tool run',
    )
    expect(wrapper.get('[data-testid="toast"]').attributes('data-severity')).toBe('warning')
    wrapper.unmount()
  })

  it('stops the active run tab after the toolbar confirmation', async () => {
    window.history.replaceState(null, '', '/#/runs/abcdef12-3456')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="toolbar-stop"]').trigger('click')
    await flushPromises()

    expect(vi.mocked(stopRun)).toHaveBeenCalledWith('abcdef12-3456')
    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('Run abcdef12-3456 stopped')
    confirm.mockRestore()
    wrapper.unmount()
  })

  it('does not stop the run when the confirmation is cancelled', async () => {
    window.history.replaceState(null, '', '/#/runs/abcdef12-3456')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="toolbar-stop"]').trigger('click')
    await flushPromises()

    expect(vi.mocked(stopRun)).not.toHaveBeenCalled()
    confirm.mockRestore()
    wrapper.unmount()
  })

  it('turns a 404 from stop into an Error toast instead of throwing', async () => {
    window.history.replaceState(null, '', '/#/runs/abcdef12-3456')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(stopRun).mockRejectedValueOnce(new Error('Run not active: abcdef12-3456'))
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="toolbar-stop"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain(
      'Error: Run not active: abcdef12-3456',
    )
    confirm.mockRestore()
    wrapper.unmount()
  })

  it('turns a 404 from pause into an Error toast instead of throwing', async () => {
    window.history.replaceState(null, '', '/#/runs/abcdef12-3456')
    vi.mocked(pauseRun).mockRejectedValueOnce(new Error('Run not active: abcdef12-3456'))
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="toolbar-pause"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain(
      'Error: Run not active: abcdef12-3456',
    )
    wrapper.unmount()
  })
})
