import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DebugSnapshot, type InspectDocument, fetchInspect } from '../lib/chrome-api'
import RunDetailView from './RunDetailView.vue'

vi.mock('../lib/chrome-api', () => ({ fetchInspect: vi.fn() }))
vi.mock('../lib/transport/live-runs', () => ({ subscribeLiveRuns: vi.fn() }))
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

const DEBUG_RICH: DebugSnapshot = {
  ...DEBUG,
  before: {
    id: 'exchange-before',
    item: { text: 'hello world', dropped: true },
    meta: { chapterId: 'ch-1' },
    variables: [
      { id: 'v1', name: 'chapter', qualifier: 'global', value: 1, timestamp: '', ephemeral: false },
    ],
  },
  after: {
    id: 'exchange-after',
    item: { text: 'hello world!', fresh: 'yes' },
    meta: { chapterId: 'ch-1' },
    variables: [
      { id: 'v1', name: 'chapter', qualifier: 'global', value: 2, timestamp: '', ephemeral: false },
      {
        id: 'v2',
        name: 'answer',
        qualifier: 'global',
        value: 'y',
        timestamp: '',
        ephemeral: false,
      },
    ],
  },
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

function mountView() {
  return mount(RunDetailView, { props: { runId: 'abcdef12-3456' } })
}

beforeEach(() => {
  localStorage.clear()
  fetchInspectMock.mockResolvedValue(DOCUMENT)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('RunDetailView debug view', () => {
  it('renders the replay snapshot as a diff-only viewer with no mode selector', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, debug: DEBUG })
    const wrapper = mountView()
    await flushPromises()

    const step = wrapper.get('[data-testid="run-detail-debug-step"]').text()
    expect(step).toContain('step 2')
    expect(step).toContain('chapterValidator')

    // Replay snapshots are diff only: a single mode hides the selector entirely.
    for (const mode of ['pretty', 'diff', 'raw']) {
      expect(wrapper.find(`[data-testid="run-detail-debug-view-${mode}"]`).exists()).toBe(false)
    }

    const fields = wrapper.get('[data-testid="run-detail-debug-fields"]')
    expect(fields.attributes('data-view-mode')).toBe('diff')
    const diff = wrapper.get('[data-testid="run-detail-debug-diff"]')
    expect(diff.attributes('data-view-mode')).toBe('diff')

    const changed = diff.get('[data-diff-kind="changed"]')
    expect(changed.text()).toContain('text')
    expect(changed.classes()).toContain('bg-amber-50')
    // Unchanged parts and rows are omitted.
    expect(wrapper.find('[data-testid="value-view-diff-part"][data-part="meta"]').exists()).toBe(
      false,
    )
    expect(diff.findAll('[data-diff-kind="same"]')).toHaveLength(0)
    wrapper.unmount()
  })

  it('renders the object debug step shape without [object Object]', async () => {
    fetchInspectMock.mockResolvedValue({
      ...DOCUMENT,
      debug: {
        ...DEBUG,
        step: { stepId: 'demo-pipe#2', name: 'chapterValidator', index: 2, type: 'tool' },
      } as unknown as DebugSnapshot,
    })
    const wrapper = mountView()
    await flushPromises()

    const step = wrapper.get('[data-testid="run-detail-debug-step"]').text()
    expect(step).toContain('chapterValidator')
    expect(step).toContain('#2')
    expect(step).toContain('tool')
    expect(step).not.toContain('[object Object]')
    wrapper.unmount()
  })

  it('falls back to stepId when the object shape has no name', async () => {
    fetchInspectMock.mockResolvedValue({
      ...DOCUMENT,
      debug: {
        ...DEBUG,
        step: { stepId: 'demo-pipe#2', index: 2 },
      } as unknown as DebugSnapshot,
    })
    const wrapper = mountView()
    await flushPromises()

    const step = wrapper.get('[data-testid="run-detail-debug-step"]').text()
    expect(step).toContain('demo-pipe#2')
    expect(step).toContain('#2')
    expect(step).not.toContain('[object Object]')
    wrapper.unmount()
  })

  it('diffs the replay snapshot with coloured added / removed / changed keys', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, debug: DEBUG_RICH })
    const wrapper = mountView()
    await flushPromises()

    const fields = wrapper.get('[data-testid="run-detail-debug-fields"]')
    expect(fields.attributes('data-view-mode')).toBe('diff')
    const diff = wrapper.get('[data-testid="run-detail-debug-diff"]')
    expect(diff.attributes('data-view-mode')).toBe('diff')

    const changed = diff.get('[data-diff-kind="changed"]')
    expect(changed.text()).toContain('text')
    expect(changed.classes()).toContain('bg-amber-50')
    expect(diff.get('[data-diff-kind="removed"]').classes()).toContain('bg-rose-50')
    expect(diff.get('[data-diff-kind="added"]').classes()).toContain('bg-emerald-50')
    expect(
      wrapper.find('[data-testid="value-view-diff-part"][data-part="variables"]').exists(),
    ).toBe(true)
    // Unchanged parts and rows are omitted from diff output.
    expect(wrapper.find('[data-testid="value-view-diff-part"][data-part="meta"]').exists()).toBe(
      false,
    )
    expect(diff.findAll('[data-diff-kind="same"]')).toHaveLength(0)
    wrapper.unmount()
  })

  it('keeps the wrapping step line and drops the before/after detail panels', async () => {
    fetchInspectMock.mockResolvedValue({ ...DOCUMENT, debug: DEBUG })
    const wrapper = mountView()
    await flushPromises()

    const step = wrapper.get('[data-testid="run-detail-debug-step"]')
    expect(step.classes()).not.toContain('truncate')
    expect(step.classes()).toContain('break-words')
    expect(step.attributes('title')).toContain('chapterValidator')

    expect(
      wrapper.get('[data-testid="run-detail-debug-fields"]').attributes('data-view-mode'),
    ).toBe('diff')
    expect(wrapper.find('[data-testid="run-detail-debug-diff"]').exists()).toBe(true)
    // The single diff viewer replaces the two before/after panels.
    expect(wrapper.find('[data-testid="run-detail-debug-before"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="run-detail-debug-after"]').exists()).toBe(false)
    wrapper.unmount()
  })
  it('widens the step drawer through the three size modes and keeps close working', async () => {
    fetchInspectMock.mockResolvedValue(TRACED)
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="run-flow-stub"]').trigger('dblclick')

    const drawer = wrapper.get('[data-testid="run-step-details"]')
    const aside = drawer.get('aside')
    // Default is `md` (480px) and the fixed width is gone from the class list.
    expect(aside.attributes('class')).toContain('w-[480px]')
    expect(aside.attributes('class')).toContain('max-w-[94vw]')
    expect(aside.attributes('class')).not.toContain('w-[440px]')

    const toggle = drawer.get('[data-testid="drawer-size-toggle"]')
    expect(toggle.attributes('data-drawer-size')).toBe('md')

    // md → xl: genuine half-viewport width with a usable floor.
    await toggle.trigger('click')
    expect(aside.attributes('class')).toContain('w-1/2')
    expect(aside.attributes('class')).toContain('min-w-[560px]')
    expect(drawer.get('[data-testid="drawer-size-toggle"]').attributes('data-drawer-size')).toBe(
      'xl',
    )
    // The choice is persisted under the drawer kind.
    expect(localStorage.getItem('mt-drawer-size:run-detail')).toBe('xl')

    // xl → sm.
    await drawer.get('[data-testid="drawer-size-toggle"]').trigger('click')
    expect(aside.attributes('class')).toContain('w-[360px]')
    expect(aside.attributes('class')).not.toContain('w-1/2')
    expect(localStorage.getItem('mt-drawer-size:run-detail')).toBe('sm')

    // Closing still unmounts the drawer overlay.
    await drawer.get('[data-testid="run-step-close"]').trigger('click')
    expect(wrapper.find('[data-testid="run-step-details"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('explains the missing trace when the run was launched without tracing', async () => {
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="run-detail-timing-demo-pipe#2"]').trigger('click')
    expect(wrapper.get('[data-testid="run-step-empty"]').text()).toContain('No trace for this step')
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
})
