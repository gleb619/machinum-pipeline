import { flushPromises, mount } from '@vue/test-utils'
import { Pane } from 'splitpanes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { listPipelines, startRun } from './lib/api'
import { BUTTONS } from './lib/contract'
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

  it('navigates and closes tabs with Alt+] / Alt+[ / Alt+W', async () => {
    const wrapper = mount(App)
    await flushPromises()
    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    await wrapper.find('button[aria-label="Router"]').trigger('click')
    await flushPromises()
    expect(activeTitle(wrapper)).toBe('Router')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'BracketLeft', altKey: true }))
    await flushPromises()
    expect(activeTitle(wrapper)).toBe('Runs')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'BracketRight', altKey: true }))
    await flushPromises()
    expect(activeTitle(wrapper)).toBe('Router')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', altKey: true }))
    await flushPromises()
    expect(tabTitles(wrapper)).toEqual(['Pipelines', 'Runs'])
    wrapper.unmount()
  })

  it('keeps one tab when the Pipelines rail icon is clicked three times', async () => {
    const wrapper = mount(App)
    await flushPromises()
    const callsAfterMount = vi.mocked(listPipelines).mock.calls.length

    const rail = wrapper.find('button[aria-label="Pipelines"]')
    await rail.trigger('click')
    await rail.trigger('click')
    await rail.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[aria-label="Workspace tabs"] [role="tab"]')).toHaveLength(1)
    expect(vi.mocked(listPipelines).mock.calls).toHaveLength(callsAfterMount)
    wrapper.unmount()
  })

  it('appends a second tab and keeps the order', async () => {
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    await flushPromises()

    // View tabs carry the generic view glyph; only doc tabs are typed by their target.
    expect(tabTitles(wrapper)).toEqual(['Pipelines', 'Runs'])
    expect(activeTitle(wrapper)).toBe('Runs')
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

  it('activates the right neighbour when a tab is closed', async () => {
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.find('button[aria-label="Runs"]').trigger('click')
    await wrapper.find('button[aria-label="Router"]').trigger('click')
    await flushPromises()
    expect(tabTitles(wrapper)).toEqual(['Pipelines', 'Runs', 'Router'])

    const runsTab = wrapper
      .findAll('[aria-label="Workspace tabs"] [role="tab"]')
      .find((tab) => tab.text().includes('Runs'))
    await runsTab?.trigger('click')
    expect(activeTitle(wrapper)).toBe('Runs')

    await wrapper.find('button[aria-label="Close Runs"]').trigger('click')
    await flushPromises()

    expect(tabTitles(wrapper)).toEqual(['Pipelines', 'Router'])
    expect(activeTitle(wrapper)).toBe('Router')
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

    const rows = wrapper.findAll('[data-testid="sidebar-pipelines-list"] button')
    const active = rows.find((row) => row.text() === 'samples/demo.ts')
    expect(active?.classes()).toEqual(
      expect.arrayContaining(['border-blue-400', 'bg-blue-50/70', 'text-blue-700', 'font-medium']),
    )
    expect(active?.attributes('aria-current')).toBe('page')

    await wrapper.get('button[data-testid="mode-flow"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="workspace-header-auto-layout"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('opens the Info route as a tab with the main pane', async () => {
    window.history.replaceState(null, '', '/#/info')
    const wrapper = mount(App)
    await flushPromises()

    expect(activeTitle(wrapper)).toBe('Info')
    expect(window.location.hash).toBe('#/info')
    expect(wrapper.find('[data-testid="main-pane"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('runs a selected process pipeline from the graph node menu', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.get('button[data-testid="toolbar-toggle-graph"]').trigger('click')
    await flushPromises()

    const graph = wrapper.findComponent(GraphPane)
    graph.vm.$emit('run-pipeline', { pipelineName: 'stats' })
    await flushPromises()

    expect(vi.mocked(startRun)).toHaveBeenCalledWith('samples/demo.ts', { pipelineName: 'stats' })
    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('Run started (stats): run-1')
    wrapper.unmount()
  })

  it('opens the Runs tab from a cold #/runs load', async () => {
    window.history.replaceState(null, '', '/#/runs')
    const wrapper = mount(App)
    await flushPromises()

    expect(activeTitle(wrapper)).toBe('Runs')
    expect(window.location.hash).toBe('#/runs')
    wrapper.unmount()
  })

  it('opens a pipeline tab from a cold #/p/<declared> load', async () => {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(tabTitles(wrapper)).toContain('demo.ts')
    expect(activeTitle(wrapper)).toBe('demo.ts')
    expect(window.location.hash).toBe('#/p/samples/demo.ts')
    wrapper.unmount()
  })

  it('rewrites a legacy %2F pipeline deep link to the canonical literal path', async () => {
    window.history.replaceState(null, '', '/#/p/samples%2Fdemo.ts')
    const wrapper = mount(App)
    await flushPromises()

    expect(activeTitle(wrapper)).toBe('demo.ts')
    expect(window.location.hash).toBe('#/p/samples/demo.ts')
    wrapper.unmount()
  })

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
})
