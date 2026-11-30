import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type InspectDocument, fetchInspect } from '../lib/chrome-api'
import InspectPanel from './InspectPanel.vue'

vi.mock('../lib/chrome-api', () => ({ fetchInspect: vi.fn() }))

const fetchMock = vi.mocked(fetchInspect)

const DOC: InspectDocument = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  state: 'paused',
  startedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:08.000Z',
  checkpoint: {
    stepId: 'source',
    state: 'done',
    children: [{ stepId: 'tool-word-counter', state: 'failed', error: 'boom' }],
  },
  logTail: ['2026-01-01T00:00:07.000Z [INFO] start'],
  deadLetters: [],
  files: ['run.log'],
}

function mountPanel(runId = 'abcdef12-3456') {
  return mount(InspectPanel, { props: { runId } })
}

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockResolvedValue(DOC)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('InspectPanel', () => {
  it('loads the document when it is mounted', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('abcdef12-3456')
    expect(wrapper.get('[data-testid="inspect-summary"]').text()).toContain('demo-pipe')
    expect(wrapper.get('[data-testid="inspect-panel"] header').text()).toContain('PAUSED')
    const step = wrapper.get('[data-testid="inspect-step-tool-word-counter"]')
    expect(step.text()).toContain('failed')
    expect(step.text()).toContain('boom')
    wrapper.unmount()
  })

  it('shows a skeleton while the document is in flight', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const wrapper = mountPanel()
    // The load starts in onMounted, so the skeleton needs one render cycle to reach the DOM.
    await flushPromises()

    expect(wrapper.find('[data-testid="inspect-loading"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="inspect-content"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('emits close from the button, Escape and the backdrop without hiding itself', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    // The parent owns visibility (T469): reporting the intent is all the panel does.
    await wrapper.get('[data-testid="inspect-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.find('[data-testid="inspect-panel"]').exists()).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(2)

    await wrapper.get('[data-testid="inspect-panel"] > div').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(3)
    wrapper.unmount()
  })

  it('releases the Escape listener when it is unmounted', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    const closes = wrapper.emitted('close')
    expect(closes).toHaveLength(1)

    wrapper.unmount()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(closes).toHaveLength(1)
  })

  it('loads another run through a remount', async () => {
    const first = mountPanel('abcdef12-3456')
    await flushPromises()
    first.unmount()

    fetchMock.mockResolvedValue({ ...DOC, runId: 'fedcba65-4321', pipelineId: 'other-pipe' })
    const second = mountPanel('fedcba65-4321')
    await flushPromises()

    expect(fetchMock).toHaveBeenLastCalledWith('fedcba65-4321')
    expect(second.get('[data-testid="inspect-content"]').text()).toContain('other-pipe')
    second.unmount()
  })

  it('surfaces a failed inspection with a retry', async () => {
    fetchMock.mockRejectedValueOnce(new Error('HTTP 404'))
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.get('[data-testid="inspect-error"]').text()).toContain('HTTP 404')
    await wrapper.get('[data-testid="inspect-retry"]').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="inspect-content"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('requests nothing when no run tab is active', async () => {
    const wrapper = mountPanel('')
    await flushPromises()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="inspect-content"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="inspect-loading"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('cycles and persists the drawer width', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    const aside = wrapper.get('[data-testid="inspect-panel"] aside')
    expect(aside.classes()).toContain('w-[480px]')
    await wrapper.get('[data-testid="drawer-size-toggle"]').trigger('click')

    expect(aside.classes()).toContain('w-1/2')
    expect(localStorage.getItem('mt-drawer-size:inspect')).toBe('xl')
    wrapper.unmount()
  })
})
