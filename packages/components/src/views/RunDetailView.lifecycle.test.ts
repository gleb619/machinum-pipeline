import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeepAlive, defineComponent, h } from 'vue'
import { type InspectDocument, fetchInspect } from '../lib/chrome-api'
import { type LiveRun, subscribeLiveRuns } from '../lib/transport/live-runs'
import { type UiSettingsStore, createUiSettingsStore } from '../lib/ui-settings'
import { provideUiSettings } from '../lib/ui-settings-context'
import RunDetailView from './RunDetailView.vue'

vi.mock('../lib/chrome-api', () => ({ fetchInspect: vi.fn() }))
vi.mock('../lib/transport/live-runs', () => ({ subscribeLiveRuns: vi.fn() }))
vi.mock('./RunFlowPane.vue', () => ({
  default: { name: 'RunFlowPaneStub', props: ['pipelineFile'], template: '<div />' },
}))

const subscribeLiveRunsMock = vi.mocked(subscribeLiveRuns)
const fetchInspectMock = vi.mocked(fetchInspect)
const liveSinks: Array<(runs: LiveRun[]) => void> = []

const DOCUMENT: InspectDocument = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  pipelineFile: 'pipelines/demo.ts',
  state: 'done',
  startedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:01:04.000Z',
  checkpoint: { stepId: 'demo-pipe#1', state: 'done' },
  steps: [{ stepId: 'demo-pipe#1', state: 'done', durationMs: 12 }],
  logTail: ['demo#1.log: [INFO] start'],
  logFiles: [{ name: 'demo#1.log', lines: 1, bytes: 42 }],
  deadLetters: [],
  files: ['run.log', 'state.json'],
}

function mountView() {
  return mount(RunDetailView, { props: { runId: 'abcdef12-3456' } })
}

beforeEach(() => {
  localStorage.removeItem('mt-drawer-size:run-detail')
  fetchInspectMock.mockResolvedValue(DOCUMENT)
  liveSinks.length = 0
  subscribeLiveRunsMock.mockImplementation((sink: (runs: LiveRun[]) => void) => {
    liveSinks.push(sink)
    return () => {
      const at = liveSinks.indexOf(sink)
      if (at >= 0) liveSinks.splice(at, 1)
    }
  })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('RunDetailView lifecycle', () => {
  it('unsubscribes from the transport on unmount', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(liveSinks).toHaveLength(1)

    wrapper.unmount()
    expect(liveSinks).toHaveLength(0)
  })

  it('stops timers and the live subscription while deactivated and resumes on activate', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const host = mount(KeepAliveHost, { props: { show: true } })
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(1)
    expect(liveSinks).toHaveLength(1)

    await host.get('[data-testid="run-detail-refresh"]').trigger('click')
    await host.get('[data-testid="run-detail-refresh-5s"]').trigger('click')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await host.setProps({ show: false })
    await flushPromises()
    expect(liveSinks).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)

    await host.setProps({ show: true })
    await flushPromises()
    expect(liveSinks).toHaveLength(1)
    // Re-activated tab refreshes from a snapshot (quiet reload, no skeleton).
    expect(fetchInspectMock).toHaveBeenCalledTimes(3)
    expect(host.find('[data-testid="run-detail-loading"]').exists()).toBe(false)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    host.unmount()
    expect(liveSinks).toHaveLength(0)
    vi.useRealTimers()
  })

  it('keeps polling while hidden when memory.pauseBackground is disabled', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const store = createUiSettingsStore({ storage: null })
    store.set({ memory: { pauseBackground: false } })
    const host = mount(SettingsKeepAliveHost, { props: { show: true, store } })
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(1)
    expect(liveSinks).toHaveLength(1)

    await host.get('[data-testid="run-detail-refresh"]').trigger('click')
    await host.get('[data-testid="run-detail-refresh-5s"]').trigger('click')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)

    await host.setProps({ show: false })
    await flushPromises()
    // Opted out of the pause: timers and the live subscription survive going offscreen.
    expect(liveSinks).toHaveLength(1)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetchInspectMock).toHaveBeenCalledTimes(3)

    host.unmount()
    store.dispose()
    vi.useRealTimers()
  })
})

/**
 * KeepAlive host: direct `mount(RunDetailView)` never receives `onDeactivated`, so the lifecycle
 * tests toggle this wrapper's `show` prop instead.
 */
const KeepAliveHost = defineComponent({
  components: { RunDetailView },
  props: { show: { type: Boolean, default: true } },
  template: '<KeepAlive><RunDetailView v-if="show" run-id="abcdef12-3456" /></KeepAlive>',
})

/** Same host, plus a real settings store so `memory.pauseBackground` can be toggled. */
const SettingsKeepAliveHost = defineComponent({
  props: {
    show: { type: Boolean, default: true },
    store: { type: Object as () => UiSettingsStore, required: true },
  },
  setup(props) {
    provideUiSettings(props.store)
    return () =>
      h(KeepAlive, null, {
        default: () => (props.show ? h(RunDetailView, { runId: 'abcdef12-3456' }) : null),
      })
  },
})
