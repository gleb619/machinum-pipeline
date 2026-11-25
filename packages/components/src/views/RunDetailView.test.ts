import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type InspectDocument, fetchInspect } from '../lib/chrome-api'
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
