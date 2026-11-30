import { flushPromises, mount } from '@vue/test-utils'
import { Pane } from 'splitpanes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { listPipelines, runTool, startRun } from './lib/api'
import { fetchInspect, runInstall } from './lib/chrome-api'
import { activeProjectId, setActiveProject } from './lib/project'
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

describe('App project switch (T399)', () => {
  afterEach(() => {
    setActiveProject(null)
    window.history.replaceState(null, '', '/')
    vi.mocked(listPipelines).mockReset()
    vi.mocked(listPipelines).mockResolvedValue([
      { path: 'samples/demo.ts', declared: 'samples/demo.ts' },
    ])
  })

  it('switches project in place: history updates, same document, stores refetch', async () => {
    vi.mocked(listPipelines)
      .mockResolvedValueOnce([{ path: 'samples/demo.ts', declared: 'samples/demo.ts' }])
      .mockResolvedValue([{ path: 'other/book.ts', declared: 'other/book.ts' }])
    const documentBefore = document
    const wrapper = mount(App)
    await flushPromises()
    vi.mocked(listPipelines).mockClear()
    expect(wrapper.get('[data-testid="project-select"]').element).toBeInstanceOf(HTMLSelectElement)

    await wrapper.get('[data-testid="project-select"]').setValue('sample1')
    await flushPromises()

    // Same document: no load event, no location.assign round trip.
    expect(document).toBe(documentBefore)
    expect(window.location.pathname).toBe('/p/sample1/')
    expect(activeProjectId()).toBe('sample1')
    // Stores refetched under the new project context (the sidebar list is App store fed).
    expect(vi.mocked(listPipelines).mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain('other/book.ts')
    wrapper.unmount()
  })

  it('back/forward walks the project history and refetches without a reload', async () => {
    vi.mocked(listPipelines)
      .mockResolvedValueOnce([{ path: 'samples/demo.ts', declared: 'samples/demo.ts' }])
      .mockResolvedValue([{ path: 'other/book.ts', declared: 'other/book.ts' }])
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="project-select"]').setValue('sample1')
    await flushPromises()
    expect(activeProjectId()).toBe('sample1')
    vi.mocked(listPipelines).mockClear()

    // Back: same document, project context returns to the default root.
    window.history.back()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flushPromises()

    expect(window.location.pathname).toBe('/')
    expect(activeProjectId()).toBeNull()
    expect(vi.mocked(listPipelines).mock.calls.length).toBeGreaterThanOrEqual(1)
    wrapper.unmount()
  })

  it('adopts the project from a deep-link path at boot', async () => {
    window.history.replaceState(null, '', '/p/sample1/')
    const wrapper = mount(App)
    await flushPromises()

    expect(activeProjectId()).toBe('sample1')
    wrapper.unmount()
  })
})

describe('App chrome', () => {
  it('renders the mt wordmark and an optional project selector', async () => {
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('[data-testid="toolbar-logo"]').text()).toBe('mt')
    const select = wrapper.get('[data-testid="project-select"]')
    expect(select.findAll('option')).toHaveLength(2)
    expect((select.element as HTMLSelectElement).value).toBe('sample2')
    wrapper.unmount()
  })

  it('opens the Settings tab and applies a mode change to the toolbar', async () => {
    window.history.replaceState(null, '', '/#/settings')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="settings-view"]').exists()).toBe(true)
    const select = wrapper.get('[data-testid="settings-mode"]')
    await select.setValue('flow')
    await flushPromises()

    expect((wrapper.get('[data-testid="settings-mode"]').element as HTMLSelectElement).value).toBe(
      'flow',
    )
    const stored = JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}')
    expect(stored.mode).toBe('flow')
    wrapper.unmount()
  })

  it('persists the memory settings from the Settings screen', async () => {
    window.history.replaceState(null, '', '/#/settings')
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="settings-memory-keep-alive"]').setValue('8')
    await flushPromises()
    await wrapper.get('[data-testid="settings-memory-max-tabs"]').setValue('3')
    await flushPromises()
    await wrapper.get('[data-testid="settings-memory-pause"]').setValue(false)
    await flushPromises()

    const stored = JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}')
    expect(stored.memory).toMatchObject({
      keepAliveTabs: 8,
      maxOpenTabs: 3,
      pauseBackground: false,
    })
    wrapper.unmount()
  })

  it('inspects a run from the run detail view', async () => {
    window.history.replaceState(null, '', '/#/runs/abcdef12-3456')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="inspect-button"]').exists()).toBe(false)
    const inspect = wrapper.get('[data-testid="run-detail-inspect"]')
    expect(inspect.attributes('disabled')).toBeUndefined()
    await inspect.trigger('click')
    await flushPromises()

    expect(vi.mocked(fetchInspect)).toHaveBeenCalledWith('abcdef12-3456')
    expect(wrapper.find('[data-testid="run-inspect-drawer"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('drops the install action from the workspace header', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="install-button"]').exists()).toBe(false)
    expect(vi.mocked(runInstall)).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('opens the annotation registry view from the Annotations route', async () => {
    window.history.replaceState(null, '', '/#/annotations')
    const wrapper = mount(App)
    await flushPromises()

    expect(
      wrapper.get('[aria-label="Workspace tabs"] [role="tab"][aria-selected="true"]').text(),
    ).toContain('Annotations')
    expect(window.location.hash).toBe('#/annotations')
    expect(wrapper.find('[data-testid="annotation-registry"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('marks a dirty editor tab and guards unload', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    wrapper.findComponent(EditorPane).vm.$emit('dirty-change', true)
    await flushPromises()
    expect(wrapper.find('[data-testid="tabstrip-dirty-pipeline-samples-demo-ts"]').exists()).toBe(
      true,
    )

    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    wrapper.unmount()
  })

  it('closes other tabs from the tab menu', async () => {
    window.history.replaceState(null, '', '/#/runs')
    const wrapper = mount(App)
    await flushPromises()
    await wrapper.get('[data-testid="tabstrip-menu-button"]').trigger('click')
    await wrapper.get('[data-testid="tabstrip-menu-close-others"]').trigger('click')
    await flushPromises()

    expect(tabTitles(wrapper)).toEqual(['Runs'])
    wrapper.unmount()
  })
  it('shows the workspace header only on document tabs, never on screens', async () => {
    window.history.replaceState(null, '', '/#/pipelines')
    const views = mount(App)
    await flushPromises()
    expect(views.find('[data-testid="workspace-header"]').exists()).toBe(false)
    expect(views.find('[data-testid="editor-footer"]').exists()).toBe(false)
    views.unmount()

    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const editor = mount(App)
    await flushPromises()
    expect(editor.find('[data-testid="workspace-header"]').exists()).toBe(true)
    editor.unmount()
  })

  it('renders the editor footer in the workspace header, not inside the editor pane', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    const header = wrapper.get('[data-testid="workspace-header"]')
    expect(header.find('[data-testid="editor-footer"]').exists()).toBe(true)
    expect(header.find('[data-testid="editor-save"]').exists()).toBe(true)
    // The editor keeps the whole pane: no footer row inside it anymore.
    expect(wrapper.find('[data-testid="editor-pane"] [data-testid="editor-footer"]').exists()).toBe(
      false,
    )
    wrapper.unmount()
  })

  it('hides the editor footer in flow-only mode where the pane is not mounted', async () => {
    window.localStorage.setItem('mt-ui-settings', JSON.stringify({ mode: 'flow' }))
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="workspace-header"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="editor-pane"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="editor-footer"]').exists()).toBe(false)
    wrapper.unmount()
  })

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

  it('shows the Runs body on a run tab without overwriting the boot default', async () => {
    window.localStorage.setItem(
      'mt-ui-settings',
      JSON.stringify({
        mode: 'editor',
        split: 60,
        sidebar: { collapsed: false, panel: 'pipelines' },
        editor: { autosave: 'manual' },
        policies: {},
      }),
    )
    window.history.replaceState(null, '', '/#/runs/abcdef12-3456')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-runs-filter"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines-list"]').exists()).toBe(false)
    // T467: `sidebar.panel` is the boot default only, so route navigation does not rewrite it.
    const stored = JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}')
    expect(stored.sidebar.panel).toBe('pipelines')
    wrapper.unmount()
  })

  it('keeps the sidebar panel on the route screen across hash navigation and reopen', async () => {
    window.localStorage.setItem(
      'mt-ui-settings',
      JSON.stringify({
        mode: 'editor',
        split: 60,
        sidebar: { collapsed: false, panel: 'pipelines' },
        editor: { autosave: 'manual' },
        policies: {},
      }),
    )
    window.history.replaceState(null, '', '/#/runs/abcdef12-3456')
    const wrapper = mount(App)
    await flushPromises()
    expect(wrapper.find('[data-testid="sidebar-runs-filter"]').exists()).toBe(true)

    // The reported repro: a run tab is active, then the user hash-navigates to Pipelines.
    window.location.hash = '#/pipelines'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-pipelines-list"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(false)
    expect(wrapper.get('[aria-label="Pipelines"][role="tab"]').attributes('aria-selected')).toBe(
      'true',
    )

    // Clicking the already-active rail screen collapses; reopening restores *its* panel.
    const rail = wrapper.get('[aria-label="Pipelines"][role="tab"]')
    await rail.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar"]').classes()).toContain('w-12')

    await rail.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar"]').classes()).toContain('w-72')
    expect(wrapper.find('[data-testid="sidebar-pipelines-list"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders a Run not found stub and a warning toast for an unknown run id', async () => {
    const missingRunId = '9384a2a3-5834-4902-a276-e8164d535a41'
    window.history.replaceState(null, '', `/#/runs/${missingRunId}`)
    const wrapper = mount(App)
    await flushPromises()

    const stub = wrapper.get('[data-testid="run-not-found"]')
    expect(stub.text()).toContain(missingRunId)
    expect(stub.text()).toContain('Run not found')
    // The previous screen body must not leak through under a stale Runs tab.
    expect(wrapper.find('[data-testid="pipelines-list"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('was not found')

    await wrapper.get('[data-testid="run-not-found-back"]').trigger('click')
    await flushPromises()
    expect(window.location.hash).toBe('#/runs')
    expect(wrapper.find('[data-testid="runs-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="run-not-found"]').exists()).toBe(false)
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
