import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DebugSnapshot, type InspectDocument, fetchInspect } from '../lib/chrome-api'
import RunDetailView from './RunDetailView.vue'

vi.mock('../lib/chrome-api', () => ({ fetchInspect: vi.fn() }))

vi.mock('./RunFlowPane.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'RunFlowPaneStub',
      props: {
        pipelineFile: { type: String, default: null },
        runStates: { type: Object, default: () => ({}) },
        focusStepId: { type: String, default: null },
      },
      setup(props) {
        return () =>
          h('div', {
            'data-testid': 'run-flow-stub',
            'data-pipeline': props.pipelineFile ?? '',
            'data-focus': props.focusStepId ?? '',
            'data-states': JSON.stringify(props.runStates),
          })
      },
    }),
  }
})

const fetchInspectMock = vi.mocked(fetchInspect)

const DOCUMENT: InspectDocument = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  pipelineFile: 'pipelines/demo.ts',
  state: 'done',
  startedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:01:04.000Z',
  checkpoint: {
    stepId: 'demo-pipe#1',
    state: 'done',
    children: [{ stepId: 'demo-pipe#2', state: 'done' }],
  },
  steps: [
    { stepId: 'demo-pipe#1', state: 'done', durationMs: 12, logFile: 'logs/demo#1.log' },
    { stepId: 'demo-pipe#2', state: 'done', durationMs: 1_200, logFile: 'logs/demo#2.log' },
  ],
  logTail: ['demo#1.log: [INFO] start', 'demo#2.log: [INFO] done'],
  logFiles: [
    { name: 'demo#1.log', lines: 2, bytes: 80 },
    { name: 'demo#2.log', lines: 1, bytes: 42 },
  ],
  deadLetters: [],
  files: ['run.log', 'state.json'],
}

const DEBUG: DebugSnapshot = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  stepIndex: 2,
  step: 'chapterValidator',
  durationMs: 1_200,
  before: {
    id: 'exchange-before',
    item: { text: 'hello world' },
    meta: { chapterId: 'ch-1' },
    variables: [],
  },
  after: {
    id: 'exchange-after',
    item: { text: 'hello world!' },
    meta: { chapterId: 'ch-1' },
    variables: [],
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

  it('defaults to the split mode when the pipeline file is known', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(fetchInspectMock).toHaveBeenCalledWith('abcdef12-3456')
    expect(wrapper.get('header').text()).toContain('Run abcdef12-3456')
    expect(wrapper.get('header').text()).toContain('DONE')
    expect(wrapper.get('[data-testid="run-mode-split"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="run-flow-stub"]').attributes('data-pipeline')).toBe(
      'pipelines/demo.ts',
    )
    expect(wrapper.get('[data-testid="run-detail-pipeline-link"]').attributes('href')).toBe(
      '#/p/pipelines/demo.ts',
    )
    wrapper.unmount()
  })

  it('falls back to Info when the run names no pipeline file', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, pipelineFile: undefined })
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.get('[data-testid="run-mode-info"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="run-flow-stub"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="run-mode-split"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="run-mode-flow"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('switches between info, split and flow modes', async () => {
    const wrapper = mountView()
    await flushPromises()
    const info = wrapper.get('[data-testid="run-detail-info"]')

    expect((info.element as HTMLElement).style.display).toBe('')
    await wrapper.get('[data-testid="run-mode-flow"]').trigger('click')
    expect((info.element as HTMLElement).style.display).toBe('none')
    expect(wrapper.get('[data-testid="run-mode-flow"]').attributes('aria-pressed')).toBe('true')

    await wrapper.get('[data-testid="run-mode-info"]').trigger('click')
    expect((info.element as HTMLElement).style.display).toBe('')
    expect(wrapper.find('[data-testid="run-flow-stub"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the checkpoint tree, step timings and aggregated logs', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.get('[data-testid="run-detail-checkpoint-summary"]').text()).toContain('2 / 2')
    expect(wrapper.find('[data-testid="run-detail-step-demo-pipe#2"]').exists()).toBe(true)
    const timing = wrapper.get('[data-testid="run-detail-timing-demo-pipe#2"]')
    expect(timing.text()).toContain('demo-pipe#2')
    expect(timing.text()).toContain('1s')
    expect(wrapper.get('[data-testid="run-detail-log-lines"]').text()).toContain('[INFO] done')
    expect(wrapper.get('[data-testid="run-detail-log-file-demo-1-log"]').text()).toBe('demo#1.log')
    wrapper.unmount()
  })

  it('filters logs and can focus a timing row in the flow', async () => {
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-timing-demo-pipe#2"]').trigger('click')
    expect(wrapper.get('[data-testid="run-flow-stub"]').attributes('data-focus')).toBe(
      'demo-pipe#2',
    )

    await wrapper.get('[data-testid="run-detail-log-filter"]').setValue('start')
    expect(wrapper.get('[data-testid="run-detail-log-lines"]').text()).toContain('[INFO] start')
    expect(wrapper.get('[data-testid="run-detail-log-lines"]').text()).not.toContain('done')

    await wrapper.get('[data-testid="run-detail-log-file-demo-2-log"]').trigger('click')
    expect(
      (wrapper.get('[data-testid="run-detail-log-filter"]').element as HTMLInputElement).value,
    ).toBe('demo#2.log')
    wrapper.unmount()
  })

  it('renders the replay snapshot before and after with pretty/raw views', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, debug: DEBUG })
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.get('[data-testid="run-detail-debug-step"]').text()).toContain('step 2')
    expect(wrapper.get('[data-testid="run-detail-debug-step"]').text()).toContain(
      'chapterValidator',
    )
    expect(wrapper.get('[data-testid="run-detail-debug-before-item"]').text()).toContain(
      'hello world',
    )
    expect(wrapper.get('[data-testid="run-detail-debug-after-item"]').text()).toContain(
      'hello world!',
    )

    await wrapper.get('[data-testid="run-detail-debug-view-raw"]').trigger('click')
    expect(wrapper.get('[data-testid="run-detail-debug-before-item"]').text()).toBe(
      '{"text":"hello world"}',
    )
    wrapper.unmount()
  })

  it('copies the run id from the header', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-copy-id"]').trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('abcdef12-3456')
    expect(wrapper.text()).toContain('Run id copied')
    wrapper.unmount()
  })

  it('opens the runtime explain drawer from Inspect', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="run-inspect-drawer"]').exists()).toBe(false)
    await wrapper.get('[data-testid="run-detail-inspect"]').trigger('click')

    const drawer = wrapper.get('[data-testid="run-inspect-drawer"]')
    expect(drawer.get('[data-testid="markdown-log"]').text()).toContain('Run explain')
    await drawer.get('[data-testid="run-inspect-close"]').trigger('click')
    expect(wrapper.find('[data-testid="run-inspect-drawer"]').exists()).toBe(false)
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
    expect(wrapper.find('[data-testid="run-detail-info"]').exists()).toBe(true)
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

  it('copies the Markdown report through the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-copy"]').trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledTimes(1)
    expect(String(writeText.mock.calls[0]?.[0])).toContain('# Run abcdef12')
    wrapper.unmount()
  })

  it('reports an unavailable clipboard instead of throwing', async () => {
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-copy"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Copy failed')
    wrapper.unmount()
  })
})
