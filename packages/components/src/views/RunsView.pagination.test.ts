import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type RunInfo, listRuns, pauseRun, resumeRun } from '../lib/api'
import { type LiveRun, liveTier, onLiveState, subscribeLiveRuns } from '../lib/transport/live-runs'
import RunsView from './RunsView.vue'

vi.mock('../lib/api', () => ({
  listRuns: vi.fn(),
  pauseRun: vi.fn(),
  resumeRun: vi.fn(),
}))

vi.mock('../lib/transport/live-runs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/transport/live-runs')>()),
  subscribeLiveRuns: vi.fn(),
  onLiveState: vi.fn(),
  liveTier: vi.fn(() => 'offline'),
}))

const subscribeLiveRunsMock = vi.mocked(subscribeLiveRuns)
const liveTierMock = vi.mocked(liveTier)
const listRunsMock = vi.mocked(listRuns)
const liveSinks: Array<(runs: LiveRun[]) => void> = []

async function drain(): Promise<void> {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
}

function run(id: string, state: string, started?: string): RunInfo {
  return { id, state, ...(started === undefined ? {} : { started }) }
}

function ids(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll('[data-testid="runs-list"] li code').map((cell) => cell.text())
}

beforeEach(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  vi.mocked(pauseRun).mockResolvedValue(undefined)
  vi.mocked(resumeRun).mockResolvedValue(undefined)
  listRunsMock.mockResolvedValue([])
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

describe('RunsView deterministic order and keyboard access (T591)', () => {
  it('orders page 1 newest first with id ascending on equal timestamps', async () => {
    listRunsMock.mockResolvedValue([
      run('b', 'done', '2026-11-24T10:00:00Z'),
      run('old', 'done', '2026-11-22T10:00:00Z'),
      run('a', 'done', '2026-11-24T10:00:00Z'),
      run('new', 'done', '2026-11-25T10:00:00Z'),
    ])
    const wrapper = mount(RunsView)
    await drain()

    expect(ids(wrapper)).toEqual(['new', 'a', 'b', 'old'])
    wrapper.unmount()
  })

  it('collapses duplicate run ids', async () => {
    listRunsMock.mockResolvedValue([
      run('dup', 'done', '2026-11-24T10:00:00Z'),
      run('dup', 'running', '2026-11-24T10:00:00Z'),
      run('other', 'done', '2026-11-23T10:00:00Z'),
    ])
    const wrapper = mount(RunsView)
    await drain()

    expect(ids(wrapper)).toEqual(['dup', 'other'])
    expect(wrapper.get('[data-testid="run-row-dup"]').text()).toContain('DONE')
    wrapper.unmount()
  })

  it('opens a row with Enter and Space and announces page changes', async () => {
    listRunsMock.mockResolvedValue([run('r-1', 'done')])
    const wrapper = mount(RunsView)
    await drain()

    const row = wrapper.get('[data-testid="run-row-r-1"]')
    expect(row.attributes('role')).toBe('button')
    expect(row.attributes('tabindex')).toBe('0')
    expect(wrapper.get('[data-testid="runs-page-indicator"]').attributes('aria-live')).toBe(
      'polite',
    )

    await row.trigger('keydown', { key: 'Enter' })
    await row.trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('open-run')).toEqual([['r-1'], ['r-1']])
    wrapper.unmount()
  })

  it('clears the filter on Escape', async () => {
    listRunsMock.mockResolvedValue([run('alpha', 'done'), run('beta', 'done')])
    const wrapper = mount(RunsView)
    await drain()

    const input = wrapper.get('[data-testid="runs-filter"]')
    await input.setValue('alpha')
    expect(ids(wrapper)).toEqual(['alpha'])

    await input.trigger('keydown', { key: 'Escape' })
    expect((input.element as HTMLInputElement).value).toBe('')
    expect(ids(wrapper)).toEqual(['alpha', 'beta'])
    wrapper.unmount()
  })
})

describe('RunsView live pagination anchor (T591)', () => {
  const base = Date.UTC(2026, 10, 24, 12, 0, 0)
  const stamped = (count: number): RunInfo[] =>
    Array.from({ length: count }, (_, index) =>
      run(
        `run-${String(index).padStart(3, '0')}`,
        'done',
        new Date(base - index * 60_000).toISOString(),
      ),
    )
  const snapshot = (entries: RunInfo[]): LiveRun[] =>
    entries.map((entry) => ({
      id: entry.id,
      state: entry.state,
      rev: 'r1',
      ...(entry.started === undefined ? {} : { started: entry.started }),
    }))

  beforeEach(() => {
    vi.useFakeTimers()
    liveTierMock.mockReturnValue('sse')
  })

  it('keeps the first row of page 2 when a new run prepends', async () => {
    const existing = stamped(45)
    const fresh = run('fresh', 'running', new Date(base + 60_000).toISOString())
    listRunsMock.mockResolvedValueOnce(existing).mockResolvedValue([fresh, ...existing])
    const wrapper = mount(RunsView)
    await drain()

    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    expect(ids(wrapper)[0]).toBe('run-020')

    liveSinks[0]?.(snapshot([fresh, ...existing]))
    await drain()

    expect(ids(wrapper)[0]).toBe('run-020')
    expect(wrapper.get('[data-testid="runs-page-indicator"]').text()).toBe('Page 2 of 3')
    wrapper.unmount()
  })

  it('clamps to page 1 on shrink and does not jump back when the list regrows', async () => {
    const existing = stamped(45)
    const [newest] = existing
    listRunsMock.mockResolvedValue(existing)
    const wrapper = mount(RunsView)
    await drain()

    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    await wrapper.get('[data-testid="runs-next"]').trigger('click')
    expect(wrapper.get('[data-testid="runs-page-indicator"]').text()).toBe('Page 3 of 3')

    liveSinks[0]?.(snapshot(newest === undefined ? [] : [newest]))
    await drain()
    expect(wrapper.get('[data-testid="runs-page-indicator"]').text()).toBe('Page 1 of 1')

    liveSinks[0]?.(snapshot(existing))
    await drain()
    expect(wrapper.get('[data-testid="runs-page-indicator"]').text()).toBe('Page 1 of 3')
    wrapper.unmount()
  })
})
