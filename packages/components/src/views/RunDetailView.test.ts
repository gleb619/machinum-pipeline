import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeepAlive, defineComponent, h } from 'vue'
import { type DebugSnapshot, type InspectDocument, fetchInspect } from '../lib/chrome-api'
import { type LiveRun, subscribeLiveRuns } from '../lib/transport/live-runs'
import { type UiSettingsStore, createUiSettingsStore } from '../lib/ui-settings'
import { provideUiSettings } from '../lib/ui-settings-context'
import RunDetailView from './RunDetailView.vue'

vi.mock('../lib/chrome-api', () => ({ fetchInspect: vi.fn() }))
vi.mock('../lib/transport/live-runs', () => ({ subscribeLiveRuns: vi.fn() }))

const subscribeLiveRunsMock = vi.mocked(subscribeLiveRuns)
/** Snapshots pushed by the fake transport into the mounted view. */
const liveSinks: Array<(runs: LiveRun[]) => void> = []

vi.mock('./RunFlowPane.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'RunFlowPaneStub',
      props: {
        pipelineFile: { type: String, default: null },
        pipelineId: { type: String, default: null },
        pipelineName: { type: String, default: null },
        runStates: { type: Object, default: () => ({}) },
        focusStepId: { type: String, default: null },
      },
      emits: ['select-node', 'open-details'],
      setup(props, { emit }) {
        const details = () =>
          emit('open-details', {
            nodeId: 'demo-pipe#2',
            stepId: 'demo-pipe#2',
            pipelineName: 'demo-chain',
          })
        return () =>
          h('div', {
            'data-testid': 'run-flow-stub',
            'data-pipeline': props.pipelineFile ?? '',
            'data-pipeline-id': props.pipelineId ?? '',
            'data-pipeline-name': props.pipelineName ?? '',
            'data-focus': props.focusStepId ?? '',
            'data-states': JSON.stringify(props.runStates),
            onClick: () => emit('select-node', { nodeId: 'demo-pipe#2', name: 'x', kind: 'tool' }),
            onDblclick: details,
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

const TRACED: InspectDocument = {
  ...DOCUMENT,
  pipelineName: 'demo-chain',
  checkpoint: { stepId: 'demo-pipe#1', state: 'done' },
  steps: undefined,
  trace: [
    {
      stepId: 'demo-pipe#1',
      name: 'source',
      index: 1,
      type: 'source',
      state: 'done',
      durationMs: 5,
    },
    {
      stepId: 'demo-pipe#2',
      name: 'chapterValidator',
      index: 2,
      type: 'tool',
      state: 'done',
      durationMs: 1200,
      before: {
        id: 'before',
        item: { text: 'hello world' },
        meta: { chapterId: 'ch-1' },
        variables: [],
      },
      after: {
        id: 'after',
        item: { text: 'hello world!' },
        meta: { chapterId: 'ch-1' },
        variables: [],
      },
    },
  ],
  logFiles: [
    { name: 'demo#1.log', lines: 2, bytes: 80, content: '[INFO] start\n[INFO] more' },
    { name: 'demo#2.log', lines: 1, bytes: 42, content: '[INFO] done' },
  ],
}

/**
 * Checkpoint tree written without timing fields (the engine only fills the trace): the steps grid
 * must borrow durations from `trace[]` and keep a checkpoint-only row on the `—` fallback.
 */
const TRACE_ONLY_TIMING: InspectDocument = {
  ...DOCUMENT,
  steps: undefined,
  checkpoint: {
    stepId: 'root',
    state: 'done',
    children: [
      { stepId: 'demo-pipe#1', state: 'done' },
      { stepId: 'demo-pipe#2', state: 'done' },
    ],
  },
  trace: [
    {
      stepId: 'demo-pipe#1',
      name: 'source',
      index: 1,
      type: 'source',
      state: 'done',
      durationMs: 49,
    },
    {
      stepId: 'demo-pipe#2',
      name: 'target',
      index: 2,
      type: 'target',
      state: 'done',
      durationMs: 55,
    },
  ],
}

const RUN_WITH_DEBUG: InspectDocument = {
  ...DOCUMENT,
  debug: {
    runId: DOCUMENT.runId,
    pipelineId: 'demo-pipe',
    stepIndex: 2,
    step: 'chapterValidator',
    at: '2026-01-01T00:00:06.000Z',
  } satisfies DebugSnapshot,
}

function mountView() {
  return mount(RunDetailView, { props: { runId: 'abcdef12-3456' } })
}

beforeEach(() => {
  localStorage.removeItem('mt-drawer-size:run-detail')
  fetchInspectMock.mockResolvedValue(DOCUMENT)
  liveSinks.length = 0
  subscribeLiveRunsMock.mockImplementation((sink: (runs: LiveRun[]) => void) => {
    liveSinks.push(sink)
    return () => {
      const at = liveSinks.indexOf(sink)
      if (at >= 0) liveSinks.splice(at, 1)
    }
  })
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
    // The info grid is collapsed by default; its file anchor lives inside the disclosure.
    await wrapper.get('[data-testid="run-detail-info-toggle"]').trigger('click')
    expect(wrapper.get('[data-testid="run-detail-pipeline-file-link"]').attributes('href')).toBe(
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
    const info = wrapper.get('[data-testid="run-detail-info-pane"]')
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
    await wrapper.get('[data-testid="run-detail-checkpoint-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="run-detail-step-demo-pipe#2"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="run-detail-step-duration-demo-pipe#2"]').text()).toBe('1s')
    const timing = wrapper.get('[data-testid="run-detail-timing-demo-pipe#2"]')
    expect(timing.text()).toContain('demo-pipe#2')
    expect(timing.text()).toContain('1s')
    await wrapper.get('[data-testid="run-detail-logs-toggle"]').trigger('click')
    expect(wrapper.get('[data-testid="run-detail-logs-merged"]').text()).toContain('[INFO] done')
    expect(wrapper.find('[data-testid="run-detail-report"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('collapses the checkpoint body but keeps the summary visible', async () => {
    const wrapper = mountView()
    await flushPromises()

    const toggle = wrapper.get('[data-testid="run-detail-checkpoint-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-testid="run-detail-checkpoint-body"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="run-detail-checkpoint-summary"]').exists()).toBe(true)
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('[data-testid="run-detail-checkpoint-body"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('collapses the log body behind a line/file summary by default', async () => {
    const wrapper = mountView()
    await flushPromises()

    const toggle = wrapper.get('[data-testid="run-detail-logs-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-testid="run-detail-logs-body"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="run-detail-logs-merged"]').exists()).toBe(false)
    const summary = wrapper.get('[data-testid="run-detail-logs-summary"]').text()
    expect(summary).toContain('2 lines')
    expect(summary).toContain('2 files')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('[data-testid="run-detail-logs-body"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="run-detail-logs-merged"]').text()).toContain('[INFO] done')
    wrapper.unmount()
  })

  it('orders checkpoint, replay snapshot, logs and dead letters', async () => {
    fetchInspectMock.mockResolvedValue(RUN_WITH_DEBUG)
    const wrapper = mountView()
    await flushPromises()

    const html = wrapper.get('[data-testid="run-detail-info-pane"]').html()
    const ids = [
      'run-detail-checkpoint',
      'run-detail-debug',
      'run-detail-logs',
      'run-detail-dead-letters',
    ]
    const positions = ids.map((id) => html.indexOf(`data-testid="${id}"`))
    expect(positions.every((at) => at >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    wrapper.unmount()
  })

  it('collapses run info by default and keeps the duration in the summary', async () => {
    const wrapper = mountView()
    await flushPromises()

    const toggle = wrapper.get('[data-testid="run-detail-info-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    const summary = wrapper.get('[data-testid="run-detail-info-summary"]').text()
    expect(summary).toContain('Duration')
    expect(summary).toContain('1m 04s')
    expect(summary).toContain('2026-01-01 00:00')
    expect(wrapper.text()).not.toContain('Pipeline file')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('[data-testid="run-detail-info"]').text()).toContain('Pipeline file')
    wrapper.unmount()
  })

  it('omits the pipeline chip when the export name is default', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, pipelineName: 'default' })
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('header span.font-mono.truncate').exists()).toBe(false)
    expect(wrapper.get('header').text()).not.toContain('default')
    wrapper.unmount()
  })

  it('opens the pipeline tab from the header button', async () => {
    const wrapper = mountView()
    await flushPromises()

    const link = wrapper.get('[data-testid="run-detail-pipeline-link"]')
    expect(link.element.tagName).toBe('BUTTON')
    expect(link.attributes('disabled')).toBeUndefined()
    await link.trigger('click')
    expect(wrapper.emitted('open-pipeline')).toEqual([['pipelines/demo.ts']])
    wrapper.unmount()
  })

  it('disables the header pipeline button when the run names no pipeline file', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, pipelineFile: undefined })
    const wrapper = mountView()
    await flushPromises()
    expect(
      wrapper.get('[data-testid="run-detail-pipeline-link"]').attributes('disabled'),
    ).toBeDefined()
    wrapper.unmount()
  })

  it('filters logs, shows the per-file list when All logs is off, and focuses timings', async () => {
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-logs-toggle"]').trigger('click')
    const all = wrapper.get('[data-testid="run-detail-logs-all"]')
    expect(all.attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="run-detail-logs-merged"]').text()).toContain('[INFO] done')
    await wrapper.get('[data-testid="run-detail-log-filter"]').setValue('start')
    const merged = wrapper.get('[data-testid="run-detail-logs-merged"]').text()
    expect(merged).toContain('[INFO] start')
    expect(merged).not.toContain('done')
    await all.trigger('click')
    expect(all.attributes('aria-pressed')).toBe('false')
    expect(wrapper.find('[data-testid="run-detail-logs-merged"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="run-detail-log-lines"]').text()).toContain('[INFO] start')
    await wrapper.get('[data-testid="run-detail-log-file-demo-2-log"]').trigger('click')
    expect(
      (wrapper.get('[data-testid="run-detail-log-filter"]').element as HTMLInputElement).value,
    ).toBe('demo#2.log')
    await wrapper.get('[data-testid="run-detail-timing-demo-pipe#2"]').trigger('click')
    expect(wrapper.get('[data-testid="run-flow-stub"]').attributes('data-focus')).toBe(
      'demo-pipe#2',
    )
    expect(wrapper.get('[data-testid="run-detail-timing-demo-pipe#2"]').classes()).toContain(
      'bg-blue-50',
    )
    expect(wrapper.find('[data-testid="run-step-details"]').exists()).toBe(true)
    await wrapper.get('[data-testid="run-detail-timing-demo-pipe#1"]').trigger('click')
    expect(wrapper.get('[data-testid="run-flow-stub"]').attributes('data-focus')).toBe(
      'demo-pipe#1',
    )
    expect(wrapper.get('[data-testid="run-detail-timing-demo-pipe#1"]').classes()).toContain(
      'bg-blue-50',
    )
    wrapper.unmount()
  })

  it('merges every inline log file body with --- dividers', async () => {
    fetchInspectMock.mockResolvedValue(TRACED)
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-logs-toggle"]').trigger('click')
    const merged = wrapper.get('[data-testid="run-detail-logs-merged"]').text()
    expect(merged).toContain('[INFO] start\n[INFO] more\n---\n[INFO] done')
    wrapper.unmount()
  })

  it('borrows step durations from the trace and keeps the checkpoint fallback', async () => {
    fetchInspectMock.mockResolvedValue(TRACE_ONLY_TIMING)
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.get('[data-testid="run-detail-timing-duration-demo-pipe#1"]').text()).toBe(
      '49ms',
    )
    expect(wrapper.get('[data-testid="run-detail-timing-duration-demo-pipe#2"]').text()).toBe(
      '55ms',
    )
    // The synthetic root has no trace row: the checkpoint value has no timing, so `—` stays.
    expect(wrapper.get('[data-testid="run-detail-timing-duration-root"]').text()).toBe('—')
    expect(wrapper.findAll('[data-testid^="run-detail-timing-duration-"]')).toHaveLength(3)
    wrapper.unmount()
  })

  it('rebuilds the step list from the trace when the checkpoint has only a root', async () => {
    fetchInspectMock.mockResolvedValue(TRACED)
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="run-detail-checkpoint-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="run-detail-step-demo-pipe#2"]').exists()).toBe(false)
    const trace = wrapper.get('[data-testid="run-detail-steps-trace"]')
    expect(wrapper.get('[data-testid="run-detail-step-duration-demo-pipe#2"]').text()).toBe('1s')
    expect(trace.findAll('li')).toHaveLength(2)
    expect(trace.text()).toContain('demo-pipe#2')
    expect(trace.text()).toContain('1s')
    expect(wrapper.get('[data-testid="run-detail-steps-trace-note"]').text()).toContain('trace')
    expect(wrapper.get('[data-testid="run-detail-checkpoint-summary"]').text()).toContain('2 / 2')
    wrapper.unmount()
  })

  it('selects a flow node without a drawer, then opens the inspector from Details', async () => {
    fetchInspectMock.mockResolvedValue(TRACED)
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="run-flow-stub"]').trigger('click')
    expect(wrapper.get('[data-testid="run-flow-stub"]').attributes('data-focus')).toBe(
      'demo-pipe#2',
    )
    // Selection alone highlights the node: the step drawer waits for the panel's button.
    expect(wrapper.find('[data-testid="run-step-details"]').exists()).toBe(false)
    await wrapper.get('[data-testid="run-flow-stub"]').trigger('dblclick')
    expect(wrapper.get('[data-testid="run-flow-stub"]').attributes('data-focus')).toBe(
      'demo-pipe#2',
    )
    const drawer = wrapper.get('[data-testid="run-step-details"]')
    expect(drawer.text()).toContain('chapterValidator')
    expect(drawer.text()).toContain('tool')
    expect(drawer.text()).toContain('1s')
    // The panel carries the run's name and the step timing, like the tool drawer does.
    expect(wrapper.get('[data-testid="run-step-run-name"]').text()).toBe('demo-chain')
    expect(wrapper.get('[data-testid="run-step-timing"]').text()).toContain('1s')

    // One shared viewer carries all three modes; diff is the default.
    const viewer = wrapper.get('[data-testid="run-step-view"]')
    expect(viewer.attributes('data-view-mode')).toBe('diff')
    expect(wrapper.get('[data-testid="run-step-view-diff"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.find('[data-testid="run-step-view-tree"]').exists()).toBe(false)
    // The six per-part panels are gone: the viewer renders the whole exchange.
    expect(wrapper.find('[data-testid="run-step-before-item"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="run-step-after-item"]').exists()).toBe(false)

    // Diff shows only the changed item string.
    const diffRow = wrapper.get('[data-testid="run-step-view-diff-row"]')
    expect(diffRow.attributes('data-diff-kind')).toBe('changed')
    expect(diffRow.text()).toContain('hello world')

    // Pretty is the merged tree view.
    await wrapper.get('[data-testid="run-step-view-pretty"]').trigger('click')
    expect(wrapper.get('[data-testid="run-step-view"]').attributes('data-view-mode')).toBe('pretty')
    expect(wrapper.find('[data-testid="run-step-view"] [data-testid="json-tree"]').exists()).toBe(
      true,
    )

    // Raw is the pretty-printed JSON of the output exchange.
    await wrapper.get('[data-testid="run-step-view-raw"]').trigger('click')
    expect(wrapper.get('[data-testid="run-step-view"]').attributes('data-view-mode')).toBe('raw')
    expect(wrapper.get('[data-testid="value-view-raw"]').text()).toContain('"text": "hello world!"')
    await wrapper.get('[data-testid="run-step-close"]').trigger('click')
    expect(wrapper.find('[data-testid="run-step-details"]').exists()).toBe(false)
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

  it('refetches from the refresh menu and lists every cadence', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="run-detail-refresh-menu"]').exists()).toBe(false)
    await wrapper.get('[data-testid="run-detail-refresh"]').trigger('click')
    const menu = wrapper.get('[data-testid="run-detail-refresh-menu"]')
    expect(menu.text()).toContain('Manual')
    for (const value of ['5s', '10s', '30s', '60s']) {
      expect(menu.find(`[data-testid="run-detail-refresh-${value}"]`).exists()).toBe(true)
    }
    expect(
      wrapper.get('[data-testid="run-detail-refresh-manual"]').attributes('aria-checked'),
    ).toBe('true')

    await wrapper.get('[data-testid="run-detail-refresh-now"]').trigger('click')
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="run-detail-refresh-menu"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('polls on a cadence and clears the timer when Manual is picked again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const wrapper = mountView()
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="run-detail-refresh"]').trigger('click')
    await wrapper.get('[data-testid="run-detail-refresh-5s"]').trigger('click')
    expect(wrapper.get('[data-testid="run-detail-refresh"]').attributes('aria-expanded')).toBe(
      'false',
    )
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)

    await wrapper.get('[data-testid="run-detail-refresh"]').trigger('click')
    await wrapper.get('[data-testid="run-detail-refresh-manual"]').trigger('click')
    await vi.advanceTimersByTimeAsync(15_000)
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    vi.useRealTimers()
  })

  it('refetches on a pushed snapshot whose rev changed and skips an unchanged one', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(1)

    liveSinks[0]?.([{ id: 'abcdef12-3456', state: 'running', rev: 'a' }])
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)

    liveSinks[0]?.([{ id: 'abcdef12-3456', state: 'running', rev: 'a' }])
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('renders a bounded log window and exposes later lines on scroll', async () => {
    const lines = Array.from({ length: 500 }, (_, index) => `line ${index}`)
    fetchInspectMock.mockResolvedValue({
      ...DOCUMENT,
      logFiles: [{ name: 'big.log', lines: 500, bytes: 4_000, content: lines.join('\n') }],
    })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-logs-toggle"]').trigger('click')
    const merged = wrapper.get('[data-testid="run-detail-logs-merged"]')
    expect(merged.text()).toContain('line 0')
    expect(merged.text()).not.toContain('line 400')
    // Unmeasured container (jsdom): bounded first-200-line fallback, not the whole tail.
    expect(merged.text()).toContain('line 199')
    expect(merged.text()).not.toContain('line 200')

    const element = merged.element as HTMLElement
    Object.defineProperty(element, 'clientHeight', { configurable: true, value: 160 })
    element.scrollTop = 16 * 400
    await merged.trigger('scroll')
    await flushPromises()

    const scrolled = wrapper.get('[data-testid="run-detail-logs-merged"]').text()
    expect(scrolled).toContain('line 400')
    expect(scrolled).not.toContain('line 0')
    wrapper.unmount()
  })
})
