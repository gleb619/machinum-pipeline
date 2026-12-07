import { flushPromises, mount } from '@vue/test-utils'
import { Pane } from 'splitpanes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { runTool, startRun } from './lib/api'
import { BUTTONS } from './lib/contract'
import { useNotifications } from './lib/notifications'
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

const editorHandleMocks = vi.hoisted(() => ({
  revealLine: vi.fn(),
  focus: vi.fn(),
  format: vi.fn(),
  find: vi.fn(),
  nextMarker: vi.fn(),
}))

// The panes fetch through `fetchSource` (webui endpoint), not `lib/api`.
vi.mock('./panes/source', () => ({
  fetchSource: vi.fn().mockResolvedValue({
    declared: 'samples/demo.ts',
    path: '/p/samples/demo.ts',
    text: 'definePipeline()',
  }),
}))

// Monaco never enters jsdom: a stub exposes the imperative handle EditorPane delegates to.
vi.mock('./panes/PipelineCodeEditor.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    __esModule: true,
    default: defineComponent({
      name: 'PipelineCodeEditor',
      props: {
        value: { type: String, required: true },
        theme: { type: String, required: true },
        dirty: { type: Boolean, default: false },
        lenses: { type: Array, default: () => [] },
      },
      emits: ['update:value', 'change', 'save', 'markers', 'cursor', 'lens-action'],
      setup(props, { expose }) {
        expose({
          revealLine: editorHandleMocks.revealLine,
          focus: editorHandleMocks.focus,
          format: editorHandleMocks.format,
          find: editorHandleMocks.find,
          nextMarker: editorHandleMocks.nextMarker,
        })
        return () => h('div', { 'data-testid': 'editor-code' }, props.value)
      },
    }),
  }
})

vi.mock('./lib/api', () => ({
  RUN_LOG_LEVELS: ['debug', 'info', 'warn', 'error', 'silent'],
  readRunLogLevel: vi.fn().mockReturnValue(null),
  writeRunLogLevel: vi.fn(),
  listPipelines: vi
    .fn()
    .mockResolvedValue([{ path: 'samples/demo.ts', declared: 'samples/demo.ts' }]),
  fsTree: vi.fn().mockResolvedValue({ path: '', entries: [], truncated: false }),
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

describe('App shell', () => {
  it('renders the rail, the tab strip, the splitter shell and the status bar', async () => {
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="app-shell"]').exists()).toBe(true)
    expect(wrapper.find('[role="tablist"][aria-orientation="vertical"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Workspace tabs"]').exists()).toBe(true)
    // The workspace header belongs to document tabs (pipeline/run), not to the screens.
    expect(wrapper.find('[data-testid="workspace-header"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="workspace-panes"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="main-pane"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="status-bar"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="status-sse"]').text()).toContain('sse live')
    wrapper.unmount()
  })

  it('starts in editor mode: no flow panel, full-width main pane', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(window.localStorage.getItem('mt-ui-settings')).toBeNull()
    expect(wrapper.get('button[data-testid="mode-editor"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="editor-pane"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="graph-pane"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-pane-slot"]').exists()).toBe(false)
    const panes = wrapper.findAllComponents(Pane)
    expect(panes).toHaveLength(1)
    expect(panes[0]?.props('size')).toBe(100)
    wrapper.unmount()
  })

  it('cycles editor -> split -> flow -> editor on Alt+G and persists the mode', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', altKey: true }))
    await flushPromises()
    await flushPromises()

    expect(wrapper.find('[data-testid="graph-pane"]').exists()).toBe(true)
    expect(JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}').mode).toBe('split')
    const panes = wrapper.findAllComponents(Pane)
    expect(panes).toHaveLength(2)
    expect(panes[0]?.props('size')).toBe(60)
    expect(panes[1]?.props('size')).toBe(40)
    expect(
      wrapper.get('button[data-testid="toolbar-toggle-graph"]').attributes('aria-pressed'),
    ).toBe('true')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', altKey: true }))
    await flushPromises()
    expect(wrapper.find('[data-testid="editor-pane"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-pane"]').exists()).toBe(true)
    expect(JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}').mode).toBe('flow')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', altKey: true }))
    await flushPromises()
    expect(wrapper.find('[data-testid="graph-pane"]').exists()).toBe(false)
    expect(JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}').mode).toBe('editor')
    wrapper.unmount()
  })

  it('switches modes from the workspace header and keeps only the relevant pane', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('button[data-testid="mode-flow"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="main-pane"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-pane-slot"]').exists()).toBe(true)
    let panes = wrapper.findAllComponents(Pane)
    expect(panes).toHaveLength(1)
    expect(panes[0]?.props('size')).toBe(100)

    await wrapper.get('button[data-testid="toolbar-toggle-graph"]').trigger('click')
    await flushPromises()
    panes = wrapper.findAllComponents(Pane)
    expect(panes).toHaveLength(2)
    expect(panes[0]?.props('size')).toBe(60)
    expect(panes[1]?.props('size')).toBe(40)

    await wrapper.get('button[data-testid="mode-editor"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="main-pane"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="graph-pane"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps a user-dragged split when the flow panel is shown', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    window.localStorage.setItem('mt-split', '35')
    const wrapper = mount(App)
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', altKey: true }))
    await flushPromises()

    const panes = wrapper.findAllComponents(Pane)
    expect(panes[0]?.props('size')).toBe(35)
    expect(panes[1]?.props('size')).toBe(65)
    wrapper.unmount()
  })

  it('toggles the sidebar with Alt+B', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const aside = wrapper.get('[data-testid="sidebar"]')
    expect(aside.classes()).toContain('w-72')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', altKey: true }))
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar"]').classes()).toContain('w-12')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', altKey: true }))
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar"]').classes()).toContain('w-72')
    wrapper.unmount()
  })

  it('focuses and reveals the pipeline filter with Alt+F', async () => {
    window.localStorage.setItem('mt-sidebar', JSON.stringify({ collapsed: true, panel: 'runs' }))
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', altKey: true }))
    await flushPromises()
    await flushPromises()

    expect(wrapper.get('[data-testid="sidebar"]').classes()).toContain('w-72')
    const input = document.querySelector('[data-testid="sidebar-pipelines-filter"]')
    expect(input).not.toBeNull()
    expect(document.activeElement).toBe(input)
    wrapper.unmount()
  })

  it('runs the active pipeline with Alt+R and reports it in the toast', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', altKey: true }))
    await flushPromises()

    expect(vi.mocked(startRun)).toHaveBeenCalledWith('samples/demo.ts', {})
    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('Run started: run-1')
    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.attributes('data-severity')).toBe('success')
    expect(toast.classes()).toContain('text-green-700')
    wrapper.unmount()
  })

  it('colours a failed run toast red instead of success green', async () => {
    vi.mocked(startRun).mockRejectedValueOnce(new Error('Server Error'))
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', altKey: true }))
    await flushPromises()

    const toast = wrapper.get('[data-testid="toast"]')
    expect(toast.attributes('data-severity')).toBe('error')
    expect(toast.classes()).toContain('text-red-700')
    expect(toast.classes()).not.toContain('text-green-700')
    expect(toast.text()).toContain('Run failed: Server Error')
    wrapper.unmount()
  })

  it('ignores shell chords while typing in a field', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', altKey: true, bubbles: true }))
    await flushPromises()

    expect(wrapper.get('[data-testid="sidebar"]').classes()).toContain('w-72')
    input.remove()
    wrapper.unmount()
  })

  it('toggles show-hotkeys on Alt and reveals data-tooltip bubbles', async () => {
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('button[data-testid="toolbar-run"]').attributes('data-tooltip')).toBe(
      'Run (Alt+R)',
    )
    expect(document.documentElement.classList.contains('show-hotkeys')).toBe(false)

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Alt', code: 'AltLeft', altKey: true }),
    )
    await flushPromises()
    expect(document.documentElement.classList.contains('show-hotkeys')).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', code: 'AltLeft' }))
    await flushPromises()
    expect(document.documentElement.classList.contains('show-hotkeys')).toBe(false)
    wrapper.unmount()
  })

  it('disables the toolbar buttons instead of hiding them without an active pipeline', async () => {
    const wrapper = mount(App)
    await flushPromises()

    for (const id of [
      'toolbar-run',
      'toolbar-pause',
      'toolbar-resume',
      'toolbar-stop',
      'toolbar-save',
    ]) {
      expect(wrapper.get(`[data-testid="${id}"]`).attributes('disabled')).toBeDefined()
    }
    // Choosing a save policy is not an action on the active tab: the menu stays available.
    expect(
      wrapper.get('[data-testid="toolbar-save-menu-toggle"]').attributes('disabled'),
    ).toBeUndefined()
    wrapper.unmount()
  })

  it('carries the rail aria attributes', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const rail = wrapper.get('[role="tablist"][aria-orientation="vertical"]')
    expect(rail.attributes('aria-label')).toBe('Screens')
    expect(rail.find('button[aria-label="Pipelines"]').exists()).toBe(true)
    expect(rail.find('button[aria-label="Settings"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('restores the sidebar and splitter sizes from localStorage', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    window.localStorage.setItem('mt-sidebar', JSON.stringify({ collapsed: true, panel: 'runs' }))
    window.localStorage.setItem('mt-graph-visible', 'true')
    window.localStorage.setItem('mt-split', '60')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('aside').classes()).toContain('w-12')
    // The shell hands the stored share to the editor pane; splitpanes normalises the geometry.
    expect(wrapper.findAllComponents(Pane)[0]?.props('size')).toBe(60)
    expect(wrapper.findAllComponents(Pane)[1]?.props('size')).toBe(40)
    wrapper.unmount()

    window.localStorage.setItem(
      'mt-ui-settings',
      JSON.stringify({ mode: 'split', split: 90, sidebar: { collapsed: false } }),
    )
    const clamped = mount(App)
    await flushPromises()
    expect(clamped.findAllComponents(Pane)[0]?.props('size')).toBe(75)
    expect(clamped.findAllComponents(Pane)[1]?.props('size')).toBe(25)
    clamped.unmount()
  })

  it('renders the toast under the tab strip', async () => {
    const wrapper = mount(App)
    await flushPromises()

    const runButton = wrapper
      .findAll('button')
      .filter((button) => button.text() === BUTTONS.run)
      .at(-1)
    await runButton?.trigger('click')
    await flushPromises()

    const toastRow = wrapper.get('[data-testid="toast-row"]')
    expect(toastRow.text()).toContain('Run started: run-1')
    const tabStrip = wrapper.get('[aria-label="Workspace tabs"]')
    expect(
      tabStrip.element.compareDocumentPosition(toastRow.element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    wrapper.unmount()
  })

  it('stores the autosave policy in the shared ui settings document', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="toolbar-save-menu-toggle"]').trigger('click')
    await wrapper.get('[data-testid="toolbar-save-mode-delay-5s"]').trigger('click')
    await flushPromises()

    const toggle = wrapper.get('[data-testid="toolbar-save-menu-toggle"]')
    expect(toggle.attributes('data-autosave')).toBe('delay-5s')
    expect(toggle.attributes('title')).toBe('Save mode: 5s delay')
    const stored = JSON.parse(window.localStorage.getItem('mt-ui-settings') ?? '{}')
    expect(stored.editor.autosave).toBe('delay-5s')
    wrapper.unmount()
  })

  it('keeps non-pipeline tabs full width in flow mode', async () => {
    window.localStorage.setItem('mt-ui-settings', JSON.stringify({ mode: 'flow' }))
    window.history.replaceState(null, '', '/#/runs')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="workspace-header"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="main-pane"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="graph-pane-slot"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="runs-view"]').exists()).toBe(true)
    const panes = wrapper.findAllComponents(Pane)
    expect(panes).toHaveLength(1)
    expect(panes[0]?.props('size')).toBe(100)
    wrapper.unmount()
  })

  it('renders Explain before the layout group on a pipeline tab', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const pipeline = mount(App)
    await flushPromises()
    const explain = pipeline.get('[data-testid="explain-button"]')
    const group = pipeline.get('[role="group"][aria-label="Workspace layout"]')
    expect(
      explain.element.compareDocumentPosition(group.element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(explain.attributes('disabled')).toBeUndefined()
    pipeline.unmount()
  })

  it('moves auto-layout to the header and marks the active pipeline in the sidebar', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="toolbar-auto-layout"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="workspace-header-auto-layout"]').exists()).toBe(false)

    const active = wrapper.get('[data-testid="sidebar-pipelines-row-samples/demo.ts"]')
    expect(active.classes()).toEqual(
      expect.arrayContaining(['border-blue-400', 'bg-blue-50/70', 'text-blue-700', 'font-medium']),
    )
    expect(active.attributes('aria-current')).toBe('page')

    await wrapper.get('button[data-testid="mode-flow"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="workspace-header-auto-layout"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('toasts once for an unknown run id and stays quiet on re-activation', async () => {
    const notifications = useNotifications()
    notifications.clear()
    const missingRunId = '9384a2a3-5834-4902-a276-e8164d535a41'
    window.history.replaceState(null, '', `/#/runs/${missingRunId}`)
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('was not found')
    expect(wrapper.get('[data-testid="toast"]').attributes('data-severity')).toBe('warning')

    // Leave and come back to the same stale run: the workspace change channel must dedupe.
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await flushPromises()
    window.history.replaceState(null, '', `/#/runs/${missingRunId}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await flushPromises()

    const warnings = wrapper
      .findAll('[data-testid^="notification-"]')
      .filter((entry) => entry.text().includes('Run not found'))
    expect(warnings).toHaveLength(1)
    wrapper.unmount()
    notifications.clear()
  })

  it('closes Explain when the active pipeline changes, including hash back/forward', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('[data-testid="explain-button"]').trigger('click')
    await waitForPane(wrapper, 'explain-panel')
    expect(wrapper.find('[data-testid="explain-panel"]').exists()).toBe(true)

    window.history.replaceState(null, '', '/#/p/samples/other.ts')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await flushPromises()
    expect(wrapper.find('[data-testid="explain-panel"]').exists()).toBe(false)

    // Back to the first pipeline: the drawer stays closed instead of resurrecting stale JSON.
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await flushPromises()
    expect(wrapper.find('[data-testid="explain-panel"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
