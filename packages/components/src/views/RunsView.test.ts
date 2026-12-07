import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type PipelineInfo,
  type RunInfo,
  listPipelines,
  listRuns,
  pauseRun,
  resumeRun,
  startRun,
} from '../lib/api'
import { BUTTONS, TEXT } from '../lib/contract'
import { noteApiDown, resetOnlineState } from '../lib/online'
import { type LiveRun, liveTier, onLiveState, subscribeLiveRuns } from '../lib/transport/live-runs'
import PipelinesView from './PipelinesView.vue'
import RunsView from './RunsView.vue'

vi.mock('../lib/api', () => ({
  listPipelines: vi.fn(),
  listRuns: vi.fn(),
  pauseRun: vi.fn(),
  resumeRun: vi.fn(),
  startRun: vi.fn(),
}))

vi.mock('../lib/transport/live-runs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/transport/live-runs')>()),
  subscribeLiveRuns: vi.fn(),
  onLiveState: vi.fn(),
  liveTier: vi.fn(() => 'offline'),
}))

const subscribeLiveRunsMock = vi.mocked(subscribeLiveRuns)
const liveTierMock = vi.mocked(liveTier)
/** Snapshots pushed by the fake transport into the mounted view. */
const liveSinks: Array<(runs: LiveRun[]) => void> = []

const listRunsMock = vi.mocked(listRuns)
const pauseRunMock = vi.mocked(pauseRun)
const resumeRunMock = vi.mocked(resumeRun)
// Only the cross-view row-contract test mounts PipelinesView.
const listPipelinesMock = vi.mocked(listPipelines)
const startRunMock = vi.mocked(startRun)

/** `flushPromises` schedules with setImmediate, which fake timers freeze. */
async function drain(): Promise<void> {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
}

function run(id: string, state: string, started?: string): RunInfo {
  return { id, state, ...(started === undefined ? {} : { started }) }
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
}

beforeEach(() => {
  setDocumentHidden(false)
  pauseRunMock.mockResolvedValue(undefined)
  resumeRunMock.mockResolvedValue(undefined)
  listRunsMock.mockResolvedValue([])
  listPipelinesMock.mockResolvedValue([])
  startRunMock.mockResolvedValue({ runId: 'run-1' })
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
})

describe('RunsView rows', () => {
  it('stays blank while the first fetch is in flight (§6 has no Runs loading text)', () => {
    listRunsMock.mockReturnValue(new Promise<RunInfo[]>(() => {}))
    const wrapper = mount(RunsView)
    expect(wrapper.text()).toBe('')
    expect(wrapper.find('[data-testid="runs-view"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="runs-loading"]').attributes('aria-busy')).toBe('true')
    wrapper.unmount()
  })

  it('shows the §6 empty sentence and jumps to Pipelines', async () => {
    const wrapper = mount(RunsView)
    await drain()

    expect(wrapper.get('[data-testid="runs-empty"]').text()).toContain(TEXT.noRuns)
    await wrapper.get('[data-testid="runs-open-pipelines"]').trigger('click')
    expect(wrapper.emitted('open-pipelines')).toHaveLength(1)
    wrapper.unmount()
  })

  it('renders id, uppercase state badge and started line', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'running', '2026-11-24T10:00:00Z')])
    const wrapper = mount(RunsView)
    await drain()

    expect(wrapper.get('[data-testid="runs-list"]').findAll('li')).toHaveLength(1)
    const row = wrapper.get('[data-testid="run-row-r-1"]')
    expect(row.text()).toContain('r-1')
    expect(row.text()).toContain('RUNNING')
    expect(row.text()).toContain('2026-11-24T10:00:00Z')
    expect(row.get('span').classes()).toContain('text-green-400')
    wrapper.unmount()
  })

  it('uses the same row contract as PipelinesView so both lists look like one family', async () => {
    const pipelines: PipelineInfo[] = [{ declared: 'book-translate', path: 'pipelines/book.ts' }]
    listPipelinesMock.mockResolvedValue(pipelines)
    listRunsMock.mockResolvedValue([run('r-1', 'done', '2026-11-24T10:00:00Z')])

    const runs = mount(RunsView)
    await drain()
    const pipes = mount(PipelinesView)
    await flushPromises()

    const shared = [
      'flex',
      'h-9',
      'items-center',
      'justify-between',
      'gap-2',
      'rounded-md',
      'border',
      'border-gray-300',
      'bg-gray-100/70',
      'px-2.5',
      'py-1.5',
      'hover:border-gray-400',
      'transition-colors',
    ]
    const runRow = runs.get('[data-testid="run-row-r-1"]')
    const pipeRow = pipes.get('[data-testid="pipeline-row-book-translate"]')

    expect(runRow.classes()).toEqual(expect.arrayContaining(shared))
    expect(pipeRow.classes()).toEqual(expect.arrayContaining(shared))
    expect(runRow.classes()).not.toContain('py-3')
    expect(runRow.classes()).not.toContain('rounded-lg')

    // Same list rhythm and same typography for the primary (mono) and secondary lines.
    expect(runs.get('[data-testid="runs-list"]').classes()).toEqual(
      expect.arrayContaining(['space-y-1']),
    )
    expect(pipes.get('[data-testid="pipelines-list"]').classes()).toEqual(
      expect.arrayContaining(['space-y-1']),
    )
    expect(runRow.get('code').classes()).toEqual(expect.arrayContaining(['text-xs', 'truncate']))
    expect(pipeRow.get('code').classes()).toEqual(expect.arrayContaining(['text-xs', 'truncate']))
    expect(runRow.get('span').classes()).toContain('text-[10px]')
    expect(pipeRow.get('span').classes()).toContain('text-[10px]')

    runs.unmount()
    pipes.unmount()
  })

  it('prints the pipe name beside the date and omits it when the run has none', async () => {
    listRunsMock.mockResolvedValue([
      {
        id: 'r-1',
        state: 'done',
        started: '2026-11-24T10:00:00Z',
        pipelineName: 'pipe01-beginning.ts',
        pipelineFile: 'pipelines/pipe01-beginning.ts',
      },
      run('r-2', 'done', '2026-11-24T10:00:00Z'),
    ])
    const wrapper = mount(RunsView)
    await drain()

    const named = wrapper.get('[data-testid="run-row-r-1"] [data-testid="run-pipeline-name"]')
    expect(named.text()).toBe('pipe01-beginning.ts')
    expect(named.attributes('title')).toBe('pipelines/pipe01-beginning.ts')
    expect(named.classes()).toEqual(
      expect.arrayContaining(['font-mono', 'text-[11px]', 'text-gray-500', 'truncate']),
    )
    expect(
      wrapper.get('[data-testid="run-row-r-2"]').find('[data-testid="run-pipeline-name"]').exists(),
    ).toBe(false)
    wrapper.unmount()
  })

  it('shows Pause only while running and Resume only while paused', async () => {
    listRunsMock.mockResolvedValue([
      run('r-1', 'running'),
      run('r-2', 'paused'),
      run('r-3', 'done'),
      run('r-4', 'failed'),
      run('r-5', 'pending'),
    ])
    const wrapper = mount(RunsView)
    await drain()

    const labels = wrapper.findAll('li').map((row) => row.findAll('button').map((b) => b.text()))
    expect(labels).toEqual([[BUTTONS.pause], [BUTTONS.resume], [], [], []])
    expect(wrapper.get('[data-testid="run-pause-r-1"]').text()).toBe(BUTTONS.pause)
    expect(wrapper.get('[data-testid="run-resume-r-2"]').text()).toBe(BUTTONS.resume)
    wrapper.unmount()
  })

  it('emits the §6 toast strings and refreshes after pause and resume', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'running'), run('r-2', 'paused')])
    const wrapper = mount(RunsView)
    await drain()

    await wrapper.findAll('li')[0]?.get('button').trigger('click')
    await drain()
    expect(pauseRunMock).toHaveBeenCalledWith('r-1')
    expect(wrapper.emitted('toast')?.[0]).toEqual(['Run r-1 paused'])

    await wrapper.findAll('li')[1]?.get('button').trigger('click')
    await drain()
    expect(resumeRunMock).toHaveBeenCalledWith('r-2')
    expect(wrapper.emitted('toast')?.[1]).toEqual(['Run r-2 resumed'])
    expect(listRunsMock).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('emits an Error toast when the action fails', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'running')])
    pauseRunMock.mockRejectedValue(new Error('not live in this process'))
    const wrapper = mount(RunsView)
    await drain()

    await wrapper.get('[data-testid="run-pause-r-1"]').trigger('click')
    await drain()
    expect(wrapper.emitted('toast')?.[0]).toEqual(['Error: not live in this process'])
    expect(wrapper.findAll('li')).toHaveLength(1)
    wrapper.unmount()
  })

  it('emits open-run from the row without the button re-clicking it', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'running')])
    const wrapper = mount(RunsView)
    await drain()

    await wrapper.get('li').trigger('click')
    expect(wrapper.emitted('open-run')?.[0]).toEqual(['r-1'])

    await wrapper.get('[data-testid="run-pause-r-1"]').trigger('click')
    expect(wrapper.emitted('open-run')).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('RunsView filtering and pagination', () => {
  const manyRuns = () =>
    Array.from({ length: 45 }, (_, index) => run(`run-${String(index).padStart(3, '0')}`, 'done'))

  it('renders 20 rows per page with Previous/Next and a page indicator', async () => {
    listRunsMock.mockResolvedValue(manyRuns())
    const wrapper = mount(RunsView)
    await drain()

    const rows = () => wrapper.findAll('[data-testid="runs-list"] li')
    const indicator = () => wrapper.get('[data-testid="runs-page-indicator"]').text()
    expect(rows()).toHaveLength(20)
    expect(indicator()).toBe('Page 1 of 3')
    expect(wrapper.get('[data-testid="runs-prev"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="runs-next"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    expect(indicator()).toBe('Page 2 of 3')
    expect(rows()[0]?.text()).toContain('run-020')

    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    expect(indicator()).toBe('Page 3 of 3')
    expect(rows()).toHaveLength(5)
    expect(wrapper.get('[data-testid="runs-next"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="runs-prev"]').trigger('click')
    expect(indicator()).toBe('Page 2 of 3')
    wrapper.unmount()
  })

  it('filters by id, state and pipeline name', async () => {
    listRunsMock.mockResolvedValue([
      run('alpha-1', 'done'),
      run('beta-2', 'running'),
      { id: 'gamma-3', state: 'failed', pipelineName: 'book-translate.ts' },
    ])
    const wrapper = mount(RunsView)
    await drain()

    const rows = () => wrapper.findAll('[data-testid="runs-list"] li').map((row) => row.text())
    expect(wrapper.get('[data-testid="runs-filter"]').attributes('placeholder')).toBe(
      'Filter runs…',
    )

    await wrapper.get('[data-testid="runs-filter"]').setValue('GAMMA')
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toContain('gamma-3')

    await wrapper.get('[data-testid="runs-filter"]').setValue('running')
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toContain('beta-2')

    await wrapper.get('[data-testid="runs-filter"]').setValue('book-translate')
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toContain('gamma-3')
    wrapper.unmount()
  })

  it('resets to page 1 when the filter changes', async () => {
    listRunsMock.mockResolvedValue(manyRuns())
    const wrapper = mount(RunsView)
    await drain()

    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    expect(wrapper.get('[data-testid="runs-page-indicator"]').text()).toBe('Page 3 of 3')

    await wrapper.get('[data-testid="runs-filter"]').setValue('run-00')
    expect(wrapper.get('[data-testid="runs-page-indicator"]').text()).toBe('Page 1 of 1')
    expect(wrapper.findAll('[data-testid="runs-list"] li')[0]?.text()).toContain('run-000')
    wrapper.unmount()
  })

  it('clamps the page when the run set shrinks', async () => {
    listRunsMock.mockResolvedValue(manyRuns())
    const wrapper = mount(RunsView)
    await drain()

    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    expect(wrapper.get('[data-testid="runs-page-indicator"]').text()).toBe('Page 3 of 3')

    liveSinks[0]?.([{ id: 'run-000', state: 'done', rev: 'a' }])
    await drain()
    expect(wrapper.get('[data-testid="runs-page-indicator"]').text()).toBe('Page 1 of 1')
    expect(wrapper.findAll('[data-testid="runs-list"] li')).toHaveLength(1)
    wrapper.unmount()
  })

  it('shows a no-match state when the filter excludes every run', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'done')])
    const wrapper = mount(RunsView)
    await drain()

    await wrapper.get('[data-testid="runs-filter"]').setValue('zzz')
    expect(wrapper.get('[data-testid="runs-no-match"]').text()).toContain('zzz')
    expect(wrapper.find('[data-testid="runs-list"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="runs-pagination"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('RunsView live snapshots', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    liveTierMock.mockReturnValue('sse')
  })

  it('renders a pushed snapshot without refetching', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'running')])
    const wrapper = mount(RunsView)
    await drain()
    expect(wrapper.get('li').text()).toContain('RUNNING')
    expect(listRunsMock).toHaveBeenCalledTimes(1)

    liveSinks[0]?.([{ id: 'r-1', state: 'done', rev: 'b' }])
    await drain()

    expect(wrapper.get('li').text()).toContain('DONE')
    expect(wrapper.findAll('[data-testid="runs-list"] button')).toHaveLength(0)
    expect(listRunsMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('does not arm the fallback timer above the offline tier', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'running')])
    const wrapper = mount(RunsView)
    await drain()

    vi.advanceTimersByTime(60_000)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('unsubscribes from the transport on unmount', async () => {
    const wrapper = mount(RunsView)
    await drain()
    expect(liveSinks).toHaveLength(1)

    wrapper.unmount()
    expect(liveSinks).toHaveLength(0)
  })
})

describe('RunsView offline fallback polling (layout.md §6)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    liveTierMock.mockReturnValue('offline')
  })

  it('refetches 3 s later while a run is live', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'running')])
    const wrapper = mount(RunsView)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(2_999)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(3_000)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('flips a live row to its new state on the next poll without any click', async () => {
    listRunsMock
      .mockResolvedValueOnce([run('r-1', 'running')])
      .mockResolvedValueOnce([run('r-1', 'done')])
    const wrapper = mount(RunsView)
    await drain()
    expect(wrapper.get('li').text()).toContain('RUNNING')
    expect(wrapper.findAll('[data-testid="runs-list"] button')).toHaveLength(1)

    vi.advanceTimersByTime(3_000)
    await drain()
    expect(wrapper.get('li').text()).toContain('DONE')
    expect(wrapper.findAll('[data-testid="runs-list"] button')).toHaveLength(0)
    wrapper.unmount()
  })

  it('waits 30 s when nothing is live', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'done')])
    const wrapper = mount(RunsView)
    await drain()

    vi.advanceTimersByTime(29_000)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1_000)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('keeps the last list when a poll fails and takes no toast', async () => {
    listRunsMock.mockResolvedValueOnce([run('r-1', 'done')]).mockResolvedValueOnce(null)
    const wrapper = mount(RunsView)
    await drain()
    expect(wrapper.findAll('li')).toHaveLength(1)

    vi.advanceTimersByTime(30_000)
    await drain()
    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(wrapper.emitted('toast')).toBeUndefined()
    wrapper.unmount()
  })

  it('stops polling on unmount', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'paused')])
    const wrapper = mount(RunsView)
    await drain()
    wrapper.unmount()

    vi.advanceTimersByTime(60_000)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(1)
  })

  it('stops while the document is hidden and restarts on visible', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'running')])
    const wrapper = mount(RunsView)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(1)

    setDocumentHidden(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await drain()
    vi.advanceTimersByTime(30_000)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(1)

    setDocumentHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(3_000)
    await drain()
    expect(listRunsMock).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })
})

describe('RunsView offline (T401)', () => {
  beforeEach(() => {
    localStorage.clear()
    resetOnlineState()
  })

  afterEach(() => {
    resetOnlineState()
    localStorage.clear()
  })

  it('falls back to the cached runs with a stale note when the API is down', async () => {
    localStorage.setItem(
      'mt-list-cache:runs',
      JSON.stringify({
        at: '2026-11-30T08:00:00.000Z',
        data: [{ id: 'cached-run-1', state: 'done' }],
      }),
    )
    listRunsMock.mockResolvedValue(null)
    const wrapper = mount(RunsView)
    await flushPromises()

    expect(wrapper.find('[data-testid="runs-empty"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="runs-list"]').text()).toContain('cached-run-1')
    expect(wrapper.get('[data-testid="runs-stale"]').text()).toContain('cached data')
    wrapper.unmount()
  })

  it('disables pause/resume while offline and never posts', async () => {
    listRunsMock.mockResolvedValue([
      { id: 'run-live', state: 'running' },
      { id: 'run-held', state: 'paused' },
    ])
    noteApiDown()
    const wrapper = mount(RunsView)
    await flushPromises()

    const pause = wrapper.get('[data-testid="run-pause-run-live"]')
    const resume = wrapper.get('[data-testid="run-resume-run-held"]')
    expect(pause.attributes('disabled')).toBeDefined()
    expect(resume.attributes('disabled')).toBeDefined()
    expect(pause.attributes('title')).toContain('Offline')

    await pause.trigger('click')
    await resume.trigger('click')
    expect(pauseRunMock).not.toHaveBeenCalled()
    expect(resumeRunMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
