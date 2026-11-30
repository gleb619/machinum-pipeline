import { type VueWrapper, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUN_LOG_LEVEL_STORAGE_KEY } from '../lib/api'
import { type DebugSnapshot, type InspectDocument, fetchInspect } from '../lib/chrome-api'
import { type RunDetailInfo, fetchRunInfo } from '../lib/run-detail'
import { type LiveRun, liveTier, onLiveState, subscribeLiveRuns } from '../lib/transport/live-runs'
import RunDrawer from './RunDrawer.vue'
import type { RunDrawerHandle } from './types'

vi.mock('../lib/chrome-api', () => ({ fetchInspect: vi.fn() }))
vi.mock('../lib/run-detail', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/run-detail')>()
  return { ...actual, fetchRunInfo: vi.fn() }
})
vi.mock('../lib/transport/live-runs', () => ({
  subscribeLiveRuns: vi.fn(),
  onLiveState: vi.fn(),
  liveTier: vi.fn(() => 'offline'),
}))

const fetchRunInfoMock = vi.mocked(fetchRunInfo)
const fetchInspectMock = vi.mocked(fetchInspect)
const subscribeLiveRunsMock = vi.mocked(subscribeLiveRuns)
const liveTierMock = vi.mocked(liveTier)
/** Snapshots pushed by the fake transport into the mounted drawer. */
const liveSinks: Array<(runs: LiveRun[]) => void> = []

/** `flushPromises` schedules with setImmediate, which fake timers freeze. */
async function drain(): Promise<void> {
  for (let tick = 0; tick < 20; tick += 1) await Promise.resolve()
}

function run(state: string): RunDetailInfo {
  return {
    id: 'abcdef12-3456',
    state,
    pipelineId: 'demo-pipe',
    startedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:10.000Z',
    files: ['state.json', 'run.log'],
  }
}

const INSPECT: InspectDocument = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  state: 'running',
  startedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:10.000Z',
  checkpoint: {
    stepId: 'source',
    state: 'done',
    children: [{ stepId: 'tool', state: 'in-progress' }],
  },
  logTail: ['[INFO] one', '[INFO] two'],
  deadLetters: [],
  files: ['run.log', 'state.json'],
}

const DEBUG: DebugSnapshot = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  stepIndex: 2,
  exchange: {
    id: 'exchange-2',
    item: { text: 'hi' },
    meta: {},
    variables: [],
  },
  at: '2026-01-01T00:00:09.000Z',
}

/**
 * The drawer owns its visibility (T469): tests drive the same `open()` handle App calls, so opening
 * and closing go through the production path instead of a prop.
 */
function handle(wrapper: VueWrapper): RunDrawerHandle {
  return wrapper.vm as unknown as RunDrawerHandle
}

function mountDrawer(payload: { runId?: string | null; pending?: boolean } = {}) {
  const wrapper = mount(RunDrawer)
  handle(wrapper).open({ runId: 'abcdef12-3456', ...payload })
  return wrapper
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:12.000Z'))
  fetchRunInfoMock.mockResolvedValue(run('running'))
  fetchInspectMock.mockResolvedValue(INSPECT)
  liveSinks.length = 0
  liveTierMock.mockReturnValue('offline')
  subscribeLiveRunsMock.mockImplementation((sink: (runs: LiveRun[]) => void) => {
    liveSinks.push(sink)
    return () => {
      const at = liveSinks.indexOf(sink)
      if (at >= 0) liveSinks.splice(at, 1)
    }
  })
  vi.mocked(onLiveState).mockReturnValue(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  localStorage.clear()
})

describe('RunDrawer', () => {
  it('renders the live summary, checkpoint and log tail count', async () => {
    const wrapper = mountDrawer()
    await drain()

    expect(fetchRunInfoMock).toHaveBeenCalledWith('abcdef12-3456')
    expect(fetchInspectMock).toHaveBeenCalledWith('abcdef12-3456')
    const body = wrapper.get('[data-testid="run-drawer"]').text()
    expect(body).toContain('demo-pipe')
    expect(body).toContain('2026-01-01T00:00:00.000Z')
    expect(body).toContain('2026-01-01T00:00:10.000Z')
    expect(body).toContain('12s')
    expect(body).toContain('source')
    expect(body).toContain('tool')
    expect(body).toContain('Last log tail: 2 lines')
    expect(body).toContain('RUNNING')
    expect(wrapper.get('header').text()).toContain('Run abcdef12')
    expect(wrapper.find('[data-testid="run-drawer-debug"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('emits open-details with the run id and closes from the close button', async () => {
    const wrapper = mountDrawer()
    await drain()

    await wrapper.get('[data-testid="run-drawer-details"]').trigger('click')
    expect(wrapper.emitted('open-details')).toEqual([['abcdef12-3456']])

    await wrapper.get('[data-testid="run-drawer-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('closes from the backdrop and from Escape', async () => {
    const wrapper = mountDrawer()
    await drain()

    await wrapper.get('[data-testid="run-drawer-backdrop"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    // Closing hides the surface, so a stray Escape afterwards is a no-op.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(1)

    handle(wrapper).open({ runId: 'abcdef12-3456' })
    await drain()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(2)
    wrapper.unmount()
  })

  it('stays idle until it is opened, then opens, closes and reopens on demand', async () => {
    // App keeps the drawer mounted (T469): nothing renders or fetches before `open()` is called.
    const wrapper = mount(RunDrawer)
    const drawer = handle(wrapper)
    await drain()

    expect(fetchRunInfoMock).not.toHaveBeenCalled()
    expect(fetchInspectMock).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="run-drawer"]').exists()).toBe(false)

    drawer.open({ runId: 'abcdef12-3456' })
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledWith('abcdef12-3456')
    expect(wrapper.get('[data-testid="run-drawer"]').text()).toContain('demo-pipe')

    drawer.close()
    await drain()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.find('[data-testid="run-drawer"]').exists()).toBe(false)

    // Reopening the same run refetches instead of trusting the cached body.
    fetchRunInfoMock.mockClear()
    drawer.open({ runId: 'abcdef12-3456' })
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="run-drawer"]').text()).toContain('demo-pipe')
    wrapper.unmount()
  })

  it('drops the previous run when opened for another one', async () => {
    fetchRunInfoMock
      .mockResolvedValueOnce(run('running'))
      .mockResolvedValueOnce({ ...run('done'), id: '99887766-0000', pipelineId: 'other-pipe' })
    const wrapper = mountDrawer()
    await drain()
    expect(wrapper.get('header').text()).toContain('Run abcdef12')

    handle(wrapper).open({ runId: '99887766-0000' })
    await drain()

    expect(wrapper.get('header').text()).toContain('Run 99887766')
    expect(wrapper.get('[data-testid="run-drawer"]').text()).toContain('other-pipe')
    expect(fetchRunInfoMock).toHaveBeenLastCalledWith('99887766-0000')
    wrapper.unmount()
  })

  it('refetches on a pushed snapshot whose rev changed and skips an unchanged one', async () => {
    liveTierMock.mockReturnValue('sse')
    const wrapper = mountDrawer()
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(1)

    liveSinks[0]?.([{ id: 'abcdef12-3456', state: 'running', rev: 'a' }])
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(2)

    liveSinks[0]?.([{ id: 'abcdef12-3456', state: 'running', rev: 'a' }])
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('does not arm the offline timer while the transport is live', async () => {
    liveTierMock.mockReturnValue('sse')
    const wrapper = mountDrawer()
    await drain()

    vi.advanceTimersByTime(10_000)
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('polls every second while running and stops when the run settles (offline fallback)', async () => {
    fetchRunInfoMock.mockReset()
    fetchRunInfoMock.mockResolvedValueOnce(run('running')).mockResolvedValueOnce(run('done'))
    const wrapper = mountDrawer()
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(999)
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(5_000)
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('stops polling on unmount', async () => {
    const wrapper = mountDrawer()
    await drain()
    vi.advanceTimersByTime(1_000)
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(2)

    wrapper.unmount()
    vi.advanceTimersByTime(5_000)
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(2)
  })

  it('shows the paused-after-step summary once the replay snapshot lands', async () => {
    liveTierMock.mockReturnValue('sse')
    fetchRunInfoMock.mockReset()
    fetchRunInfoMock.mockResolvedValueOnce(run('running')).mockResolvedValueOnce(run('paused'))
    fetchInspectMock
      .mockResolvedValueOnce(INSPECT)
      .mockResolvedValue({ ...INSPECT, state: 'paused', debug: DEBUG })
    const wrapper = mountDrawer()
    await drain()

    // Running: the snapshot does not exist yet, so nothing is shown.
    expect(wrapper.find('[data-testid="run-drawer-debug"]').exists()).toBe(false)

    liveSinks[0]?.([{ id: 'abcdef12-3456', state: 'paused', rev: 'b' }])
    await drain()

    const summary = wrapper.get('[data-testid="run-drawer-debug"]')
    expect(summary.text()).toContain('Paused after step 2')
    expect(summary.text()).toContain('demo-pipe')
    expect(wrapper.get('[aria-label="Run abcdef12"]').attributes('data-phase')).toBe('paused')

    // The paused exchange is shown in place, not only summarised.
    const after = wrapper.get('[data-testid="run-drawer-step-after"]')
    // ExchangeContextView renders the tagged parts; the item carries the exchange id.
    expect(after.find('[data-testid="run-drawer-step-after-item"]').exists()).toBe(true)
    expect(after.text()).toContain('"text": "hi"')
    // The legacy snapshot only persisted the post-step exchange.
    expect(wrapper.get('[data-testid="run-drawer-step-before-empty"]').text()).toContain(
      'Not captured',
    )
    wrapper.unmount()
  })

  it('shows the starting skeleton when opened eagerly before a run id exists', async () => {
    const wrapper = mountDrawer({ runId: null, pending: true })
    await drain()

    expect(wrapper.find('[data-testid="run-drawer-loading"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="run-drawer-pending"]').text()).toContain('Starting run')
    expect(wrapper.get('[data-testid="run-drawer"]').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('[aria-label="Run"]').attributes('data-phase')).toBe('pending')
    wrapper.unmount()
  })

  it('cycles the drawer width and persists the mode', async () => {
    const wrapper = mountDrawer()
    await drain()

    const aside = wrapper.get('[aria-label="Run abcdef12"]')
    expect(aside.classes()).toContain('w-[480px]')
    await wrapper.get('[data-testid="drawer-size-toggle"]').trigger('click')
    expect(aside.classes()).toContain('w-1/2')
    expect(localStorage.getItem('mt-drawer-size:run')).toBe('xl')
    wrapper.unmount()
  })

  it('opens in a pending phase before the first run record resolves', async () => {
    fetchRunInfoMock.mockReset()
    fetchRunInfoMock.mockReturnValue(new Promise(() => {}))
    const wrapper = mountDrawer()
    await drain()

    expect(wrapper.get('[data-testid="run-drawer"]').attributes('aria-busy')).toBe('true')
    const aside = wrapper.get('[aria-label="Run abcdef12"]')
    expect(aside.attributes('data-phase')).toBe('pending')
    expect(wrapper.get('[data-testid="run-drawer-pending"]').text()).toContain(
      'Waiting for the run to start',
    )
    wrapper.unmount()
  })

  it('names the paused step from the new structured step record', async () => {
    fetchRunInfoMock.mockResolvedValue(run('paused'))
    fetchInspectMock.mockResolvedValue({
      ...INSPECT,
      state: 'paused',
      debug: {
        ...DEBUG,
        step: { stepId: 'tool-word-counter-3', name: 'word-counter', index: 2, type: 'tool' },
      } as unknown as DebugSnapshot,
    })
    const wrapper = mountDrawer()
    await drain()

    expect(wrapper.get('[data-testid="run-drawer-debug"]').text()).toContain('word-counter')
    expect(wrapper.get('[data-testid="run-drawer-debug"]').text()).not.toContain('[object Object]')
    wrapper.unmount()
  })

  it('shows the readable error and does not keep polling', async () => {
    fetchRunInfoMock.mockRejectedValueOnce(new Error('Run not found'))
    const wrapper = mountDrawer()
    await drain()

    expect(wrapper.get('[data-testid="run-drawer-error"]').text()).toContain('Run not found')
    vi.advanceTimersByTime(5_000)
    await drain()
    expect(fetchRunInfoMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('persists the next-run log level and clears it back to the default', async () => {
    const wrapper = mountDrawer()
    await drain()

    const select = wrapper.get('[data-testid="run-drawer-log-level"]')
    expect((select.element as HTMLSelectElement).value).toBe('')
    expect(select.text()).toContain('Debug')
    expect(wrapper.get('[data-testid="run-drawer-log-level-hint"]').text()).toContain(
      'runs started from the studio',
    )

    await select.setValue('debug')
    expect(localStorage.getItem(RUN_LOG_LEVEL_STORAGE_KEY)).toBe('debug')
    wrapper.unmount()

    const next = mountDrawer()
    await drain()
    const reopened = next.get('[data-testid="run-drawer-log-level"]')
    expect((reopened.element as HTMLSelectElement).value).toBe('debug')

    await reopened.setValue('')
    expect(localStorage.getItem(RUN_LOG_LEVEL_STORAGE_KEY)).toBeNull()
    next.unmount()
  })
})
