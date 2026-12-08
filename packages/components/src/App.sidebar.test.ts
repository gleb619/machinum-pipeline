import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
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
  listTools: vi.fn().mockResolvedValue({
    schemaVersion: 1,
    tools: [
      {
        name: 'chapter-validator',
        source: 'samples/demo.ts',
        version: '2.1.0',
        categories: ['validator'],
        description: 'Validates a chapter against the ladder.',
        cacheable: true,
        idempotent: true,
        args: [],
        usedBy: ['samples/demo.ts'],
      },
    ],
    warnings: [],
  }),
  listWaypoints: vi.fn().mockResolvedValue([
    {
      scheme: 'jsonl',
      id: 'WT001',
      category: 'storage',
      lifestyle: 'resumable',
      source: true,
      target: true,
      description: 'JSONL file source and target.',
      example: 'jsonl://./input/*.jsonl',
      docs: [],
      samples: [],
    },
  ]),
  listFilters: vi.fn().mockResolvedValue({
    schemaVersion: 1,
    filters: [
      {
        name: 'long-enough',
        uri: 'filter://long-enough',
        usage: 'filter://long-enough/<n>',
        kind: 'code',
        binding: null,
        target: null,
        description: 'Keeps strings at least <n> characters long',
        appliesTo: 'string',
        stateful: false,
        params: [],
        examples: ['filter://long-enough/20'],
        usedBy: [],
      },
    ],
    warnings: [],
  }),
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

vi.mock('./lib/scripts-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/scripts-api')>()),
  listScripts: vi.fn().mockResolvedValue([]),
  startScript: vi.fn(),
}))

vi.mock('./lib/secrets-api', () => ({
  fetchSecrets: vi
    .fn()
    .mockResolvedValue({ schemaVersion: 1, backends: [], plaintext: [], warnings: [] }),
}))

// jsdom has no ResizeObserver; Vue Flow creates one as soon as a graph pane mounts.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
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

describe('App sidebar route', () => {
  it('keeps the route panel after settings hydration on cold load', async () => {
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

  it('returns the sidebar body to Pipelines after leaving a run tab', async () => {
    window.history.replaceState(null, '', '/#/runs')
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(false)

    await wrapper.find('button[aria-label="Pipelines"]').trigger('click')
    await flushPromises()

    expect(activeTitle(wrapper)).toBe('Pipelines')
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders the Scripts body on a cold #/scripts load with a persisted Explorer panel', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === '/api/ui/settings') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ui: { sidebar: { collapsed: false, panel: 'explorer' } } }),
        } as Response)
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`))
    }) as unknown as typeof fetch

    try {
      window.history.replaceState(null, '', '/#/scripts')
      const wrapper = mount(App)
      await flushPromises()

      expect(activeTitle(wrapper)).toBe('Scripts')
      expect(wrapper.find('[data-testid="sidebar-scripts-panel"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="sidebar-explorer-panel"]').exists()).toBe(false)
      wrapper.unmount()
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('renders the registry panel of the active registry screen', async () => {
    window.history.replaceState(null, '', '/#/tools')
    window.localStorage.setItem(
      'mt-ui-settings',
      JSON.stringify({ sidebar: { collapsed: false, panel: 'runs' } }),
    )
    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('[data-testid="sidebar-tools-panel"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="sidebar-tools-panel-list"]').text()).toContain(
      'chapter-validator',
    )
    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders live waypoint rows in the App sidebar, not just the panel shell', async () => {
    window.history.replaceState(null, '', '/#/waypoints')
    const wrapper = mount(App)
    await flushPromises()

    const panel = wrapper.get('[data-testid="sidebar-waypoints-panel"]')
    expect(panel.text()).toContain('jsonl:')
    expect(panel.text()).toContain('WT001')
    wrapper.unmount()
  })

  it('uses the persisted panel as the boot default when the route has no screen', async () => {
    window.history.replaceState(null, '', '/#/tool-runs/tool-1234')
    window.localStorage.setItem(
      'mt-ui-settings',
      JSON.stringify({ sidebar: { collapsed: false, panel: 'runs' } }),
    )
    const wrapper = mount(App)
    await flushPromises()

    expect(activeTitle(wrapper)).toBe('tool 1234')
    expect(wrapper.find('[data-testid="sidebar-runs"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sidebar-pipelines"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
