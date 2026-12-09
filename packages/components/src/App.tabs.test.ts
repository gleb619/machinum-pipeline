import { flushPromises, mount } from '@vue/test-utils'
import { Pane } from 'splitpanes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { listPipelines, startRun } from './lib/api'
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
  listRuns: vi.fn().mockResolvedValue([{ id: 'abcdef12-3456', state: 'running' }]),
  listWorkers: vi.fn().mockResolvedValue([]),
  fsFile: vi.fn().mockImplementation(async (path: string) => ({
    path,
    text: `# ${path}\n\nbody\n`,
    truncated: false,
  })),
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

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('App workspace tabs', () => {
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

  it('renders the persisted right document pane and syncs its scroll with the main pane', async () => {
    window.localStorage.setItem(
      'mt-workspace',
      JSON.stringify({
        tabs: [
          'view:pipelines',
          'file:chapters/normalized/chapter1.md',
          'file:chapters/ru/chapter1.md',
        ],
        activeId: 'file:chapters/normalized/chapter1.md',
        rightTabId: 'file:chapters/ru/chapter1.md',
      }),
    )
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="right-document-pane"]').exists()).toBe(true)
    const left = wrapper.get('[data-testid="main-pane"] [data-testid="file-view-scroll"]')
    const right = wrapper.get(
      '[data-testid="right-document-pane"] [data-testid="file-view-scroll"]',
    )
    Object.defineProperty(left.element, 'scrollHeight', { configurable: true, value: 1_000 })
    Object.defineProperty(left.element, 'clientHeight', { configurable: true, value: 200 })
    Object.defineProperty(right.element, 'scrollHeight', { configurable: true, value: 500 })
    Object.defineProperty(right.element, 'clientHeight', { configurable: true, value: 100 })

    left.element.scrollTop = 400
    await left.trigger('scroll')
    expect(right.element.scrollTop).toBe(200)

    const sync = wrapper.get('[data-testid="workspace-sync-scroll"]')
    expect(sync.attributes('aria-pressed')).toBe('true')
    await sync.trigger('click')
    expect(sync.attributes('aria-pressed')).toBe('false')

    left.element.scrollTop = 600
    await left.trigger('scroll')
    expect(right.element.scrollTop).toBe(200)

    await wrapper.get('[data-testid="right-document-close"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="right-document-pane"]').exists()).toBe(false)
    expect(tabTitles(wrapper)).toContain('chapter1.md')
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
})

describe('pipeline tab panes (T266 wiring)', () => {
  async function mountSplitPipeline() {
    window.history.replaceState(null, '', '/#/p/samples/demo.ts')
    window.localStorage.setItem('mt-ui-settings', JSON.stringify({ mode: 'split' }))
    const wrapper = mount(App)
    // EditorPane debounces its first source load by 500 ms (SOURCE_DEBOUNCE_MS).
    await vi.advanceTimersByTimeAsync(500)
    await flushPromises()
    return wrapper
  }

  it('mounts EditorPane and GraphPane with the tab declared on a pipeline tab', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = await mountSplitPipeline()

      const editor = wrapper.findComponent(EditorPane)
      const graph = wrapper.findComponent(GraphPane)
      expect(editor.exists()).toBe(true)
      expect(graph.exists()).toBe(true)
      expect(editor.props('declared')).toBe('samples/demo.ts')
      expect(graph.props('declared')).toBe('samples/demo.ts')
      // The async editor resolved: the pane is past its loading skeleton.
      expect(wrapper.findComponent({ name: 'PipelineCodeEditor' }).exists()).toBe(true)
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reveals the editor line when the graph pane emits select-step', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = await mountSplitPipeline()

      editorHandleMocks.revealLine.mockClear()
      wrapper.findComponent(GraphPane).vm.$emit('select-step', { line: 7 })
      await flushPromises()

      expect(editorHandleMocks.revealLine).toHaveBeenCalledWith(7)
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('mounts the old view without panes for a view tab', async () => {
    const wrapper = mount(App)
    await flushPromises()

    await wrapper.find('button[aria-label="Router"]').trigger('click')
    await flushPromises()

    expect(wrapper.findComponent(EditorPane).exists()).toBe(false)
    expect(wrapper.findComponent(GraphPane).exists()).toBe(false)
    expect(wrapper.find('[data-testid="main-pane"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="router-view"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders the run-not-found empty state for an unknown run tab', async () => {
    window.localStorage.setItem(
      'mt-workspace',
      JSON.stringify({ tabs: ['run:deadbeef-dead'], activeId: 'run:deadbeef-dead' }),
    )
    const wrapper = mount(App)
    await flushPromises()

    const empty = wrapper.get('[data-testid="run-not-found"]')
    expect(empty.text()).toContain('Run not found')
    expect(empty.text()).toContain('deadbeef-dead')
    expect(wrapper.findComponent(EditorPane).exists()).toBe(false)
    expect(wrapper.findComponent(GraphPane).exists()).toBe(false)
    wrapper.unmount()
  })
})
