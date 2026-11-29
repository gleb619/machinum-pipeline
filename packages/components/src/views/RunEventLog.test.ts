import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeepAlive, defineComponent, h } from 'vue'
import type { RunEventStreamHandlers, StreamLine } from '../lib/run-event-stream'
import RunEventLog from './RunEventLog.vue'

vi.mock('../lib/run-event-stream', () => ({
  subscribeRunEvents: vi.fn(),
}))

import { subscribeRunEvents } from '../lib/run-event-stream'

const subscribeMock = vi.mocked(subscribeRunEvents)

/** One fake connection: the test pushes frames and status transitions into it. */
interface FakeStream {
  runId: string
  handlers: RunEventStreamHandlers
  close: ReturnType<typeof vi.fn>
  retry: ReturnType<typeof vi.fn>
}

let streams: FakeStream[] = []

beforeEach(() => {
  streams = []
  subscribeMock.mockImplementation((runId: string, handlers: RunEventStreamHandlers) => {
    const stream: FakeStream = { runId, handlers, close: vi.fn(), retry: vi.fn() }
    streams.push(stream)
    return {
      close: stream.close,
      retry: stream.retry,
      cursor: () => 0,
      status: () => 'open',
    } as never
  })
})

afterEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

function mountLog(props: { runId?: string } = {}) {
  return mount(RunEventLog, {
    props: { runId: props.runId ?? 'r1' },
    attachTo: document.body,
  })
}

type Log = ReturnType<typeof mountLog>

/** Push one `events.jsonl` line through the newest stream. */
function push(line: Record<string, unknown>): void {
  const raw = typeof line.raw === 'string' ? line.raw : JSON.stringify(line)
  const frame: StreamLine = { raw, id: null, event: String(line.type ?? 'message') }
  streams.at(-1)?.handlers.onLine(frame)
}

function rowIds(wrapper: Log): string[] {
  return wrapper
    .findAll('[data-testid^="run-event-row-"]')
    .map((row) => row.attributes('data-testid') ?? '')
}

describe('RunEventLog', () => {
  it('opens one stream per mount and closes it on unmount', async () => {
    const wrapper = mountLog()
    await flushPromises()
    expect(subscribeMock).toHaveBeenCalledTimes(1)
    expect(streams[0]?.runId).toBe('r1')

    wrapper.unmount()
    expect(streams[0]?.close).toHaveBeenCalledTimes(1)
  })

  it('reopens a single stream when the tab is deactivated and reactivated', async () => {
    const Host = defineComponent({
      props: { show: { type: Boolean, default: true } },
      setup(props) {
        return () =>
          h(KeepAlive, null, {
            default: () => (props.show ? h(RunEventLog, { runId: 'r1' }) : null),
          })
      },
    })
    const host = mount(Host, { attachTo: document.body })
    await flushPromises()
    expect(streams).toHaveLength(1)

    await host.setProps({ show: false })
    await flushPromises()
    expect(streams[0]?.close).toHaveBeenCalled()

    await host.setProps({ show: true })
    await flushPromises()
    // A hidden tab never keeps a connection; re-activating opens exactly one again.
    expect(streams).toHaveLength(2)
    expect(streams[1]?.close).not.toHaveBeenCalled()

    host.unmount()
    expect(streams[1]?.close).toHaveBeenCalledTimes(1)
  })

  it('appends rows in arrival order and emits the derived patches', async () => {
    const wrapper = mountLog()
    push({ type: 'started', ts: '2026-11-29T12:00:00.000Z', runId: 'r1' })
    push({ type: 'step-done', ts: '2026-11-29T12:00:01.000Z', stepId: 'demo#1' })
    push({ type: 'paused', ts: '2026-11-29T12:00:02.000Z' })
    await flushPromises()

    // Append-only: the newest event stays last, it is never re-sorted by interest.
    expect(rowIds(wrapper)).toEqual(['run-event-row-0', 'run-event-row-1', 'run-event-row-2'])
    expect(wrapper.emitted('run-state')).toEqual([['running'], ['paused']])
    expect(wrapper.emitted('step-patch')).toEqual([[{ stepId: 'demo#1', state: 'done' }]])
    expect(wrapper.get('[data-testid="run-event-row-1"]').text()).toContain('step-done demo#1')
    expect(wrapper.get('[data-testid="run-event-summary"]').text()).toBe('3 events')
  })

  it('filters by level and by search without dropping the hidden rows', async () => {
    const wrapper = mountLog()
    push({ type: 'started', ts: '2026-11-29T12:00:00.000Z' })
    push({ raw: 'plain debug noise' })
    push({ type: 'paused', ts: '2026-11-29T12:00:01.000Z' })
    push({ type: 'failed', ts: '2026-11-29T12:00:02.000Z', error: 'boom' })
    await flushPromises()
    expect(rowIds(wrapper)).toHaveLength(4)

    await wrapper.get('[data-testid="run-event-level-ERROR"]').trigger('click')
    expect(rowIds(wrapper)).toEqual(['run-event-row-3'])
    expect(wrapper.get('[data-testid="run-event-summary"]').text()).toBe('4 events · 3 hidden')

    await wrapper.get('[data-testid="run-event-level-ALL"]').trigger('click')
    await wrapper.get('[data-testid="run-event-search"]').setValue('BOOM')
    expect(rowIds(wrapper)).toEqual(['run-event-row-3'])

    await wrapper.get('[data-testid="run-event-search"]').setValue('nothing-here')
    expect(rowIds(wrapper)).toEqual([])
    expect(wrapper.get('[data-testid="run-event-none"]').text()).toContain('No matching events')

    // The filter is a view, not a delete: clearing it brings every row back in order.
    await wrapper.get('[data-testid="run-event-search"]').setValue('')
    expect(rowIds(wrapper)).toHaveLength(4)
  })

  it('strips ANSI and pretty-prints the payload next to the raw copy', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mountLog()
    const raw = JSON.stringify({ type: 'failed', ts: '2026-11-29T12:03:04.000Z', error: 'boom' })
    // A real ESC byte is built, not escaped, so the source stays free of control characters.
    const esc = String.fromCharCode(27)
    const ansi = esc + '[31m' + raw + esc + '[0m'
    push({ raw: ansi })
    await flushPromises()
    const row = wrapper.get('[data-testid="run-event-row-0"]')
    // The colour codes never reach the row, and the title keeps the (stripped) raw line.
    expect(row.text()).toContain('failed — boom')
    expect(row.text()).not.toContain('[31m')
    expect(row.attributes('title')).toBe(raw)
    expect(row.get('[data-testid="run-event-expand-0"]').exists()).toBe(true)

    await wrapper.get('[data-testid="run-event-expand-0"]').trigger('click')
    expect(wrapper.get('[data-testid="run-event-payload-0"]').text()).toContain('"error": "boom"')

    await wrapper.get('[data-testid="run-event-copy-0"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(raw)
    expect(wrapper.emitted('toast')).toEqual([['Copied event #0']])
  })

  it('keeps the last good rows and offers a retry when the stream fails', async () => {
    const wrapper = mountLog()
    push({ type: 'started', ts: '2026-11-29T12:00:00.000Z' })
    await flushPromises()
    streams.at(-1)?.handlers.onStatus('error', 'sse: stream ended')
    await flushPromises()
    expect(rowIds(wrapper)).toHaveLength(1)
    expect(wrapper.get('[data-testid="run-event-error"]').text()).toContain('sse: stream ended')
    await wrapper.get('[data-testid="run-event-retry"]').trigger('click')
    expect(streams.at(-1)?.retry).toHaveBeenCalledTimes(1)
  })

  it('says loading before the stream closes and no events after', async () => {
    const wrapper = mountLog()
    await flushPromises()
    expect(wrapper.get('[data-testid="run-event-empty"]').text()).toBe('Loading events...')
    streams.at(-1)?.handlers.onStatus('closed')
    await flushPromises()
    expect(wrapper.get('[data-testid="run-event-empty"]').text()).toBe('No events recorded.')
    expect(wrapper.find('[data-testid="run-event-error"]').exists()).toBe(false)
  })

  it('unfollows on scroll up, re-arms on the bottom, and "/" and "f" act as keys', async () => {
    const wrapper = mountLog()
    const list = wrapper.get('[data-testid="run-event-list"]')
    const followButton = () =>
      wrapper.get('[data-testid="run-event-follow"]').attributes('aria-pressed')
    // jsdom has no layout: `scrollTop` reads 0 unless the element owns the property.
    let top = 0
    Object.defineProperty(list.element, 'scrollTop', {
      get: () => top,
      set: (value: number) => {
        top = value
      },
      configurable: true,
    })
    Object.defineProperty(list.element, 'scrollHeight', { value: 500, configurable: true })
    Object.defineProperty(list.element, 'clientHeight', { value: 120, configurable: true })

    push({ type: 'started', ts: '2026-11-29T12:00:00.000Z' })
    await flushPromises()
    // The tail was appended while following, so the list stayed pinned to the bottom.
    expect(top).toBe(500)
    expect(followButton()).toBe('true')
    top = 0
    await list.trigger('scroll')
    expect(followButton()).toBe('false')

    top = 380
    await list.trigger('scroll')
    expect(followButton()).toBe('true')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' }))
    await flushPromises()
    expect(followButton()).toBe('false')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }))
    expect(document.activeElement).toBe(
      wrapper.get('[data-testid="run-event-search"]').element,
    )
  })

  it('drops the old stream and clears rows when the run id changes', async () => {
    const wrapper = mountLog()
    push({ type: 'started', ts: '2026-11-29T12:00:00.000Z' })
    await flushPromises()
    await wrapper.setProps({ runId: 'r2' })
    expect(streams[0]?.close).toHaveBeenCalled()
    expect(streams).toHaveLength(2)
    expect(streams[1]?.runId).toBe('r2')
    expect(rowIds(wrapper)).toEqual([])
  })
})