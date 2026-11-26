import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InspectDocument } from '../lib/chrome-api'
import RunInspectDrawer from './RunInspectDrawer.vue'

const DOC: InspectDocument = {
  runId: 'abcdef12-3456-7890',
  pipelineId: 'demo-pipe',
  pipelineFile: 'pipelines/demo.ts',
  state: 'paused',
  startedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:08.000Z',
  checkpoint: {
    stepId: 'demo#1',
    state: 'done',
    children: [{ stepId: 'demo#2', state: 'paused' }],
  },
  logTail: ['[INFO] start', '[ERROR] boom'],
  deadLetters: [],
  files: ['run.log'],
  debug: {
    runId: 'abcdef12-3456-7890',
    pipelineId: 'demo-pipe',
    stepIndex: 2,
    step: 'tool',
    before: { id: 'before', item: { text: 'in' }, meta: {}, variables: [] },
    after: { id: 'after', item: { text: 'out' }, meta: {}, variables: [] },
    at: '2026-01-01T00:00:07.000Z',
  },
}

afterEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
})

function mountDrawer(overrides: Record<string, unknown> = {}) {
  return mount(RunInspectDrawer, {
    props: { doc: DOC, open: true, ...overrides },
  })
}

describe('RunInspectDrawer', () => {
  it('renders the explain Markdown with runtime facts', () => {
    const wrapper = mountDrawer()

    const markdown = wrapper.get('[data-testid="markdown-log"]').text()
    expect(markdown).toContain('Run explain — abcdef12')
    expect(markdown).toContain('Pipeline: demo-pipe')
    expect(markdown).toContain('Input (before)')
    expect(markdown).toContain('before')
    expect(markdown).toContain('after')
    expect(markdown).toContain('[ERROR] boom')
    wrapper.unmount()
  })

  it('does not render when closed', () => {
    const wrapper = mountDrawer({ open: false })
    expect(wrapper.find('[data-testid="run-inspect-drawer"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('closes through the button, the backdrop and Escape', async () => {
    const wrapper = mountDrawer()

    await wrapper.get('[data-testid="run-inspect-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)

    const backdrop = wrapper.get('[data-testid="run-inspect-drawer"] > div')
    await backdrop.trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(2)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(3)
    wrapper.unmount()
  })

  it('copies the explain Markdown and reports the acknowledgement', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const wrapper = mountDrawer()

    await wrapper.get('[data-testid="run-inspect-copy"]').trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledTimes(1)
    const text = String(writeText.mock.calls[0]?.[0])
    expect(text).toContain('# Run explain')
    expect(wrapper.text()).toContain('Copied')
    wrapper.unmount()
  })

  it('shows an empty state before the run document loads', () => {
    const wrapper = mountDrawer({ doc: null })
    expect(wrapper.get('[data-testid="run-inspect-empty"]').text()).toContain('not loaded')
    expect(wrapper.find('[data-testid="markdown-log"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
