import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { listPipelines, listRuns } from './lib/api'
import { noteApiDown, noteApiUp, resetOnlineState } from './lib/online'
import { retryLiveTransport } from './lib/transport/live-runs'
import { idleLiveState } from './shell/transport-status'

vi.mock('./graph/api', () => ({
  fetchPipelineGraph: vi.fn().mockResolvedValue({ declared: 'samples/demo.ts', pipelines: [] }),
}))

vi.mock('./panes/source', () => ({
  fetchSource: vi.fn().mockResolvedValue({
    declared: 'samples/demo.ts',
    path: '/p/samples/demo.ts',
    text: 'definePipeline()',
  }),
}))

// Monaco never enters jsdom.
vi.mock('./panes/PipelineCodeEditor.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    __esModule: true,
    default: defineComponent({
      name: 'PipelineCodeEditor',
      props: { value: { type: String, required: true } },
      emits: ['update:value', 'change', 'save', 'markers', 'cursor', 'lens-action'],
      setup(props) {
        return () => h('div', { 'data-testid': 'editor-code' }, props.value)
      },
    }),
  }
})

vi.mock('./lib/api', () => ({
  RUN_LOG_LEVELS: ['debug', 'info', 'warn', 'error', 'silent'],
  readRunLogLevel: vi.fn().mockReturnValue(null),
  writeRunLogLevel: vi.fn(),
  fsTree: vi.fn().mockResolvedValue({ path: '', entries: [], truncated: false }),
  listPipelines: vi.fn(),
  listRuns: vi.fn(),
  listWorkers: vi.fn().mockResolvedValue([]),
  startRun: vi.fn(),
  savePipelineSource: vi.fn(),
  pauseRun: vi.fn(),
  resumeRun: vi.fn(),
  stopRun: vi.fn(),
  runTool: vi.fn(),
  fetchRouterCost: vi.fn().mockResolvedValue(null),
  fetchRouterPanel: vi.fn(),
}))

vi.mock('./lib/transport/live-runs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/transport/live-runs')>()),
  subscribeLiveRuns: vi.fn(() => () => {}),
  onLiveState: vi.fn(() => () => {}),
  liveTier: vi.fn(() => 'offline'),
  liveState: vi.fn(() => idleLiveState()),
  forceLiveTier: vi.fn(),
  retryLiveTransport: vi.fn(),
}))

const listPipelinesMock = vi.mocked(listPipelines)
const listRunsMock = vi.mocked(listRuns)

const CACHED_PIPELINES = [{ path: 'samples/demo.ts', declared: 'samples/demo.ts' }]
const CACHED_RUNS = [{ id: 'abcdef12-3456', state: 'done' }]

function seedCache(): void {
  const at = new Date('2026-11-30T08:00:00.000Z').toISOString()
  window.localStorage.setItem(
    'mt-list-cache:pipelines',
    JSON.stringify({ at, data: CACHED_PIPELINES }),
  )
  window.localStorage.setItem('mt-list-cache:runs', JSON.stringify({ at, data: CACHED_RUNS }))
}

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
  resetOnlineState()
  listPipelinesMock.mockRejectedValue(new Error('HTTP 500'))
  listRunsMock.mockResolvedValue(null)
})

afterEach(() => {
  resetOnlineState()
  vi.clearAllMocks()
})

describe('App offline degradation (T401)', () => {
  it('shows the banner, cached lists and disabled mutations when the API is down', async () => {
    seedCache()
    noteApiDown()
    const wrapper = mount(App)
    await flushPromises()

    const banner = wrapper.get('[data-testid="offline-banner"]')
    expect(banner.text()).toContain('Offline')
    expect(banner.text()).toContain('updated')

    // Cached rows render instead of a blank screen.
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain('demo')
    await wrapper.get('button[aria-label="Runs"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-runs-list"]').text()).toContain('abcdef12')

    // Every mutation is disabled.
    for (const id of [
      'toolbar-run',
      'toolbar-pause',
      'toolbar-resume',
      'toolbar-stop',
      'toolbar-save',
    ]) {
      expect(wrapper.get(`[data-testid="${id}"]`).attributes('disabled')).toBeDefined()
    }
    expect(wrapper.get('[data-testid="toolbar-run"]').attributes('title')).toContain('offline')
    wrapper.unmount()
  })

  it('never replaces a non-empty list with an error', async () => {
    listPipelinesMock.mockResolvedValueOnce(CACHED_PIPELINES)
    listRunsMock.mockResolvedValueOnce(CACHED_RUNS)
    const wrapper = mount(App)
    await flushPromises()
    expect(wrapper.find('[data-testid="offline-banner"]').exists()).toBe(false)

    // The next load fails: the rows stay on screen.
    noteApiDown()
    listPipelinesMock.mockRejectedValue(new Error('HTTP 500'))
    listRunsMock.mockResolvedValue(null)
    await flushPromises()
    await wrapper.get('[data-testid="offline-retry"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="offline-banner"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain('demo')
    await wrapper.get('button[aria-label="Runs"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-runs-list"]').text()).toContain('abcdef12')
    wrapper.unmount()
  })

  it('retries from the banner and recovers automatically once the API answers', async () => {
    seedCache()
    noteApiDown()
    const wrapper = mount(App)
    await flushPromises()
    expect(wrapper.find('[data-testid="offline-banner"]').exists()).toBe(true)

    // The API comes back: a retry refetches, rewrites the cache and drops the banner.
    noteApiUp()
    listPipelinesMock.mockResolvedValue([
      { path: 'samples/fresh.ts', declared: 'samples/fresh.ts' },
    ])
    listRunsMock.mockResolvedValue([])
    await wrapper.get('[data-testid="offline-retry"]').trigger('click')
    await flushPromises()

    expect(vi.mocked(retryLiveTransport)).toHaveBeenCalled()
    expect(wrapper.find('[data-testid="offline-banner"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="sidebar-pipelines-list"]').text()).toContain('fresh')
    expect(JSON.parse(window.localStorage.getItem('mt-list-cache:pipelines') ?? '{}').data).toEqual(
      [{ path: 'samples/fresh.ts', declared: 'samples/fresh.ts' }],
    )
    wrapper.unmount()
  })

  it('an offline run hotkey explains why instead of firing a request', async () => {
    seedCache()
    noteApiDown()
    const wrapper = mount(App)
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', altKey: true }))
    await flushPromises()

    expect(wrapper.get('[data-testid="toast-row"]').text()).toContain('Offline')
    wrapper.unmount()
  })
})
