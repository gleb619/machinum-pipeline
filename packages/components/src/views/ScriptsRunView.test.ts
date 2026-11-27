import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import {
  type ScriptLine,
  type ScriptRunSnapshot,
  readScriptRun,
  stopScript,
} from '../lib/scripts-api'
import ScriptsRunView from './ScriptsRunView.vue'

vi.mock('../lib/scripts-api', () => ({ readScriptRun: vi.fn(), stopScript: vi.fn() }))

const readScriptRunMock = vi.mocked(readScriptRun)
const stopScriptMock = vi.mocked(stopScript)

/** `flushPromises` schedules with setImmediate, which fake timers freeze. */
async function drain(): Promise<void> {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
  await nextTick()
}

function line(seq: number, stream: 'stdout' | 'stderr', text: string): ScriptLine {
  return { seq, stream, text, at: '2026-11-27T10:00:01.000Z' }
}

function snapshot(overrides: Partial<ScriptRunSnapshot> = {}): ScriptRunSnapshot {
  return {
    id: 's1',
    name: 'build',
    command: 'pnpm run build',
    status: 'running',
    exitCode: null,
    startedAt: '2026-11-27T10:00:00.000Z',
    lines: [],
    nextSince: 0,
    ...overrides,
  }
}

function mountView() {
  return mount(ScriptsRunView, { props: { scriptRunId: 's1' } })
}

beforeEach(() => {
  vi.useFakeTimers()
  readScriptRunMock.mockResolvedValue(snapshot())
  stopScriptMock.mockResolvedValue(snapshot({ status: 'stopped' }))
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('ScriptsRunView', () => {
  it('polls every 700 ms, appends lines and stops at done', async () => {
    readScriptRunMock
      .mockResolvedValueOnce(snapshot({ lines: [line(1, 'stdout', 'first')], nextSince: 1 }))
      .mockResolvedValueOnce(
        snapshot({
          status: 'done',
          exitCode: 0,
          endedAt: '2026-11-27T10:00:02.000Z',
          lines: [line(2, 'stdout', 'second')],
          nextSince: 2,
        }),
      )
    const wrapper = mountView()
    await drain()

    expect(readScriptRunMock).toHaveBeenCalledWith('s1', 0)
    expect(wrapper.findAll('[data-testid="script-run-line"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="script-run-empty"]').exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(700)
    await drain()

    expect(readScriptRunMock).toHaveBeenLastCalledWith('s1', 1)
    expect(wrapper.findAll('[data-testid="script-run-line"]')).toHaveLength(2)
    expect(wrapper.get('[data-testid="script-run-status"]').text()).toBe('DONE')
    expect(wrapper.get('[data-testid="script-run-header"]').text()).toContain('exit 0')

    await vi.advanceTimersByTimeAsync(5_000)
    await drain()
    expect(readScriptRunMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('renders stderr lines in rose and stdout in the default colour', async () => {
    readScriptRunMock.mockResolvedValue(
      snapshot({
        status: 'done',
        exitCode: 1,
        lines: [line(1, 'stdout', 'ok'), line(2, 'stderr', 'bad')],
        nextSince: 2,
      }),
    )
    const wrapper = mountView()
    await drain()

    const rows = wrapper.findAll('[data-testid="script-run-line"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.classes()).toContain('text-gray-800')
    expect(rows[1]?.classes()).toContain('text-rose-400')
    wrapper.unmount()
  })

  it('shows the waiting state before the first lines arrive', async () => {
    readScriptRunMock.mockReturnValue(new Promise<ScriptRunSnapshot>(() => {}))
    const wrapper = mountView()
    await drain()

    expect(wrapper.get('[data-testid="script-run-empty"]').text()).toContain('Waiting for output')
    expect(wrapper.get('[data-testid="script-run-status"]').text()).toBe('LOADING')
    wrapper.unmount()
  })

  it('stops the run once and does not poll afterwards', async () => {
    readScriptRunMock.mockResolvedValue(
      snapshot({ lines: [line(1, 'stdout', 'first')], nextSince: 1 }),
    )
    stopScriptMock.mockResolvedValue(
      snapshot({ status: 'stopped', lines: [line(1, 'stdout', 'first')], nextSince: 1 }),
    )
    const wrapper = mountView()
    await drain()

    const stopButton = wrapper.get('[data-testid="script-run-stop"]')
    expect(stopButton.attributes('disabled')).toBeUndefined()
    await stopButton.trigger('click')
    await drain()

    expect(stopScriptMock).toHaveBeenCalledTimes(1)
    expect(stopScriptMock).toHaveBeenCalledWith('s1')
    expect(wrapper.get('[data-testid="script-run-status"]').text()).toBe('STOPPED')
    expect(wrapper.get('[data-testid="script-run-stop"]').attributes('disabled')).toBeDefined()

    await vi.advanceTimersByTimeAsync(3_000)
    await drain()
    expect(readScriptRunMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('dedupes lines echoed by the stop snapshot', async () => {
    readScriptRunMock.mockResolvedValue(
      snapshot({ lines: [line(1, 'stdout', 'first')], nextSince: 1 }),
    )
    stopScriptMock.mockResolvedValue(
      snapshot({
        status: 'stopped',
        lines: [line(1, 'stdout', 'first'), line(2, 'stdout', 'second')],
        nextSince: 2,
      }),
    )
    const wrapper = mountView()
    await drain()
    await wrapper.get('[data-testid="script-run-stop"]').trigger('click')
    await drain()

    expect(wrapper.findAll('[data-testid="script-run-line"]')).toHaveLength(2)
    wrapper.unmount()
  })

  it('re-polls from the refresh button', async () => {
    readScriptRunMock.mockResolvedValue(
      snapshot({ status: 'done', lines: [line(1, 'stdout', 'first')], nextSince: 1 }),
    )
    const wrapper = mountView()
    await drain()
    expect(readScriptRunMock).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="script-run-refresh"]').trigger('click')
    await drain()
    expect(readScriptRunMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('shows the error and gives up polling', async () => {
    readScriptRunMock.mockRejectedValueOnce(new Error('HTTP 404'))
    const wrapper = mountView()
    await drain()

    expect(wrapper.get('[data-testid="script-run-error"]').text()).toContain('HTTP 404')
    await vi.advanceTimersByTimeAsync(3_000)
    await drain()
    expect(readScriptRunMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('only autoscrolls while the user is pinned to the bottom', async () => {
    readScriptRunMock.mockResolvedValue(snapshot({ lines: [line(1, 'stdout', 'a')], nextSince: 1 }))
    const wrapper = mountView()
    await drain()

    const log = wrapper.get('[data-testid="script-run-log"]').element
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1_000 })
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 100 })

    // Scrolled up: the next append must not move the viewport.
    log.scrollTop = 200
    await vi.advanceTimersByTimeAsync(700)
    await drain()
    expect(log.scrollTop).toBe(200)

    // Pinned at the bottom: the next append follows the tail.
    log.scrollTop = 900
    await vi.advanceTimersByTimeAsync(700)
    await drain()
    expect(log.scrollTop).toBe(1_000)

    wrapper.unmount()
  })
})
