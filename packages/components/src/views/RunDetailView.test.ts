import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DebugSnapshot, type InspectDocument, fetchInspect } from '../lib/chrome-api'
import RunDetailView from './RunDetailView.vue'

vi.mock('../lib/chrome-api', () => ({ fetchInspect: vi.fn() }))

const fetchInspectMock = vi.mocked(fetchInspect)

const DOCUMENT: InspectDocument = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  state: 'done',
  startedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:01:04.000Z',
  checkpoint: {
    stepId: 'source',
    state: 'done',
    children: [{ stepId: 'tool', state: 'done' }],
  },
  logTail: ['[INFO] start', '[INFO] done'],
  deadLetters: [],
  files: ['run.log', 'state.json'],
}

const DEBUG: DebugSnapshot = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  stepIndex: 3,
  exchange: {
    id: 'exchange-7',
    item: { text: 'hello world' },
    meta: { chapterId: 'ch-1' },
    variables: [
      {
        id: 'var-1',
        name: 'summary',
        qualifier: 'new',
        value: 'short',
        timestamp: '2026-01-01T00:00:05.000Z',
        ephemeral: false,
      },
    ],
  },
  at: '2026-01-01T00:00:06.000Z',
}

function mountView() {
  return mount(RunDetailView, { props: { runId: 'abcdef12-3456' } })
}

beforeEach(() => {
  fetchInspectMock.mockResolvedValue(DOCUMENT)
})

afterEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
})

describe('RunDetailView', () => {
  it('shows the loading skeleton while inspect is in flight', () => {
    fetchInspectMock.mockReturnValue(new Promise<InspectDocument>(() => {}))
    const wrapper = mountView()

    expect(wrapper.find('[data-testid="run-detail-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="run-detail-loading"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="run-detail-error"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders the header and the Markdown report after loading', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(fetchInspectMock).toHaveBeenCalledWith('abcdef12-3456')
    const header = wrapper.get('header').text()
    expect(header).toContain('Run abcdef12-3456')
    expect(header).toContain('DONE')
    expect(header).toContain('demo-pipe')
    expect(wrapper.find('[data-testid="run-detail-loading"]').exists()).toBe(false)

    const log = wrapper.get('[data-testid="markdown-log"]')
    expect(log.get('h1').text()).toBe('Run abcdef12')
    expect(log.get('pre code').text()).toContain('[INFO] start')
    expect(log.text()).toContain('None.')
    wrapper.unmount()
  })

  it('shows the error and retries into the report', async () => {
    fetchInspectMock.mockRejectedValueOnce(new Error('HTTP 500'))
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.get('[data-testid="run-detail-error"]').text()).toContain('HTTP 500')
    await wrapper.get('[data-testid="run-detail-retry"]').trigger('click')
    await flushPromises()

    expect(fetchInspectMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="run-detail-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="markdown-log"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('refetches from the refresh button', async () => {
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-refresh"]').trigger('click')
    await flushPromises()

    expect(fetchInspectMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('copies the generated Markdown through the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-copy"]').trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('# Run abcdef12'))
    expect(wrapper.text()).toContain('Copied')
    wrapper.unmount()
  })

  it('reports a failed copy without throwing', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    Object.defineProperty(document, 'execCommand', { configurable: true, value: undefined })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-copy"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Copy failed')
    wrapper.unmount()
  })

  it('expands the compact inspect panel with checkpoint, dead letters and log', async () => {
    const withLetters: InspectDocument = {
      ...DOCUMENT,
      deadLetters: [
        {
          timestamp: '2026-01-01T00:00:30.000Z',
          stepId: 'tool',
          error: { name: 'Error', message: 'boom' },
        },
      ],
    }
    fetchInspectMock.mockResolvedValue(withLetters)
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="run-detail-inspect-panel"]').exists()).toBe(false)
    const inspect = wrapper.get('[data-testid="run-detail-inspect"]')
    expect(inspect.attributes('aria-expanded')).toBe('false')
    await inspect.trigger('click')

    expect(wrapper.find('[data-testid="run-detail-inspect-panel"]').exists()).toBe(true)
    expect(inspect.attributes('aria-expanded')).toBe('true')
    const checkpoint = wrapper.get('[data-testid="run-detail-inspect-checkpoint"]').text()
    expect(checkpoint).toContain('source')
    expect(checkpoint).toContain('tool')
    expect(wrapper.get('[data-testid="run-detail-inspect-dead-letters"]').text()).toContain('boom')
    expect(wrapper.get('[data-testid="run-detail-inspect-log"]').text()).toContain('[INFO] start')

    await inspect.trigger('click')
    expect(wrapper.find('[data-testid="run-detail-inspect-panel"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the replay-to-step snapshot above the inspect toggle', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, state: 'paused', debug: DEBUG })
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="run-detail-inspect-panel"]').exists()).toBe(false)
    const panel = wrapper.get('[data-testid="run-detail-debug"]')
    expect(panel.get('[data-testid="run-detail-debug-step"]').text()).toContain('demo-pipe')
    expect(panel.get('[data-testid="run-detail-debug-step"]').text()).toContain('3')
    expect(panel.get('[data-testid="run-detail-debug-at"]').text()).toBe('2026-01-01T00:00:06.000Z')
    expect(panel.get('[data-testid="run-detail-debug-item"]').text()).toContain(
      '"text": "hello world"',
    )
    expect(panel.get('[data-testid="run-detail-debug-meta"]').text()).toContain(
      '"chapterId": "ch-1"',
    )
    expect(panel.get('[data-testid="run-detail-debug-variables"]').text()).toContain(
      '"name": "summary"',
    )
    wrapper.unmount()
  })

  it('hides the debug panel for a normal run', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, debug: null })
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="run-detail-debug"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('hides the debug panel when inspect omits the field', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="run-detail-debug"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the elapsed duration with the raw range in the title', async () => {
    const wrapper = mountView()
    await flushPromises()

    const duration = wrapper.get('[data-testid="run-detail-duration"]')
    expect(duration.text()).toBe('1m 04s')
    expect(duration.attributes('title')).toBe('2026-01-01T00:00:00.000Z → 2026-01-01T00:01:04.000Z')
    wrapper.unmount()
  })

  it('filters the log lines and reports an empty match', async () => {
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="run-detail-inspect"]').trigger('click')

    const filter = wrapper.get('[data-testid="run-detail-log-filter"]')
    await filter.setValue('done')

    let log = wrapper.get('[data-testid="run-detail-inspect-log"]')
    expect(log.get('pre').text()).toBe('[INFO] done')
    expect(log.find('[data-testid="run-detail-log-empty"]').exists()).toBe(false)

    await filter.setValue('zzz')
    log = wrapper.get('[data-testid="run-detail-inspect-log"]')
    expect(log.find('pre').exists()).toBe(false)
    expect(log.get('[data-testid="run-detail-log-empty"]').text()).toContain('No matching')
    wrapper.unmount()
  })

  it('renders the checkpoint tree with a summary and not-reached markers', async () => {
    fetchInspectMock.mockResolvedValue({
      ...DOCUMENT,
      checkpoint: {
        stepId: 'source',
        state: 'done',
        children: [
          { stepId: 'tool', state: 'pending' },
          { stepId: 'bad', state: 'failed', error: 'boom' },
        ],
      },
    })
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="run-detail-inspect"]').trigger('click')

    const summary = wrapper.get('[data-testid="run-detail-checkpoint-summary"]').text()
    expect(summary).toContain('1 / 3')
    expect(summary).toContain('1 failed')

    const reached = wrapper.get('[data-testid="run-detail-step-source"]')
    expect(reached.attributes('title')).toBeUndefined()

    const pending = wrapper.get('[data-testid="run-detail-step-tool"]')
    expect(pending.attributes('title')).toBe('Not reached')
    expect(pending.classes()).toContain('text-gray-400')
    expect(pending.attributes('style')).toContain('padding-left: 12px')

    const failed = wrapper.get('[data-testid="run-detail-step-bad"]')
    expect(failed.attributes('title')).toBeUndefined()
    expect(failed.text()).toContain('boom')
    wrapper.unmount()
  })

  it('shows a checkpoint empty state when no tree was persisted', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, checkpoint: null })
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="run-detail-inspect"]').trigger('click')

    expect(wrapper.find('[data-testid="run-detail-checkpoint-summary"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="run-detail-checkpoint-empty"]').text()).toContain(
      'No checkpoint',
    )
    wrapper.unmount()
  })

  it('closes the inspect panel when the run id changes', async () => {
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="run-detail-inspect"]').trigger('click')
    expect(wrapper.find('[data-testid="run-detail-inspect-panel"]').exists()).toBe(true)

    await wrapper.setProps({ runId: 'second-run' })
    await flushPromises()
    expect(wrapper.find('[data-testid="run-detail-inspect-panel"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
