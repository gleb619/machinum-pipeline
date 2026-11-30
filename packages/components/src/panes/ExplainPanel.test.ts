import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ExplainTargetRequest,
  type PipelineExplanation,
  fetchExplanation,
} from '../lib/explain-api'
import ExplainPanel from './ExplainPanel.vue'

vi.mock('../lib/explain-api', () => ({ fetchExplanation: vi.fn() }))

const fetchMock = vi.mocked(fetchExplanation)

const EXPLANATION: PipelineExplanation = {
  schemaVersion: 1,
  command: 'mt explain',
  file: 'pipelines/normalization.ts',
  project: { name: 'demo', root: '/tmp/demo' },
  runnable: {
    kind: 'process',
    id: 'normalization',
    pipelineCount: 2,
    mode: 'sync',
    pipelines: [
      {
        id: 'normalize',
        retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
        onError: 'fail-run',
        stepCount: 2,
        steps: [
          {
            index: 1,
            type: 'source',
            name: 'books',
            stepIdName: 'books',
            stepIdPattern: 'source-books-<seq>',
            description: 'read from file://books',
            cardinality: '0 → N',
          },
          {
            index: 2,
            type: 'tool',
            name: 'normalize',
            stepIdName: 'normalize',
            stepIdPattern: 'tool-normalize-<seq>',
            description: 'normalize whitespace and quotes',
            cardinality: '1 → 1',
            retry: { max: 2, backoffMs: 500, strategy: 'fixed' },
            onError: 'skip-item',
            concurrency: 2,
          },
        ],
      },
      {
        id: 'stats',
        retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
        onError: 'fail-run',
        stepCount: 0,
        steps: [],
      },
    ],
  },
  defaults: {
    retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
    onError: 'fail-run',
    concurrency: 4,
  },
  defaultsNote: 'Defaults are the lowest priority.',
  warnings: ['step 2 resolves its tool from the registry'],
}

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockResolvedValue({ declared: 'pipelines/normalization.ts', explanation: EXPLANATION })
})

afterEach(() => {
  vi.clearAllMocks()
})

function mountPanel(overrides: { declared?: string; target?: ExplainTargetRequest | null } = {}) {
  return mount(ExplainPanel, {
    props: { declared: 'pipelines/normalization.ts', ...overrides },
  })
}

const NESTED: PipelineExplanation = {
  ...EXPLANATION,
  runnable: {
    kind: 'pipeline',
    id: 'ladder',
    pipelineCount: 1,
    pipelines: [
      {
        id: 'ladder',
        retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
        onError: 'fail-run',
        stepCount: 2,
        steps: [
          {
            index: 1,
            type: 'fork',
            name: 'fork',
            stepIdName: 'fork',
            stepIdPattern: 'fork-fork-<seq>',
            parallel: true,
            parallelNote: 'branches run in parallel',
            description: 'run 2 branches per envelope concurrently',
            cardinality: '1 → sum of 2 branch outputs',
            nested: [
              {
                id: 'branch-a',
                retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
                onError: 'fail-run',
                stepCount: 1,
                steps: [
                  {
                    index: 1,
                    type: 'flatmap',
                    stepIdName: 'flatmap',
                    stepIdPattern: 'flatmap-flatmap-<seq>',
                    description: 'fan out 1 → N using callback',
                    cardinality: '1 → N',
                  },
                ],
              },
            ],
          },
          {
            index: 2,
            type: 'subflow',
            name: 'stage',
            stepIdName: 'subflow',
            stepIdPattern: 'subflow-subflow-<seq>',
            description: 'splice inline nested pipeline',
            cardinality: 'depends on nested steps',
          },
        ],
      },
    ],
  },
  warnings: [],
}

describe('ExplainPanel', () => {
  it('reopens as a fresh mount that loads its own model', async () => {
    const first = mountPanel()
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    first.unmount()

    // Closing is an unmount and reopening a new instance (T469): the parent owns visibility
    // through `v-if` and keys the panel by `declared` + target.
    const second = mountPanel({ declared: 'pipelines/other.ts' })
    await flushPromises()
    expect(second.find('[data-testid="explain-panel"]').exists()).toBe(true)
    expect(fetchMock).toHaveBeenLastCalledWith('pipelines/other.ts')
    second.unmount()
  })

  it('shows a skeleton while the explanation is loading', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const wrapper = mountPanel()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="explain-loading"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="explain-content"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders the runnable summary, warnings and per-step descriptions', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('pipelines/normalization.ts')
    const summary = wrapper.get('[data-testid="explain-summary"]').text()
    expect(summary).toContain('process')
    expect(summary).toContain('normalization')
    expect(summary).toContain('2 pipelines')
    expect(summary).toContain('2 steps')

    expect(wrapper.get('[data-testid="explain-warnings"]').text()).toContain(
      'resolves its tool from the registry',
    )

    const step = wrapper.get('[data-testid="explain-step-normalize-2"]')
    expect(step.text()).toContain('tool')
    expect(step.text()).toContain('normalize whitespace and quotes')
    expect(step.text()).toContain('1 → 1')
    expect(step.text()).toContain('retry 2× fixed')
    expect(step.text()).toContain('onError skip-item')
    expect(step.text()).toContain('concurrency 2')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('renders nested pipelines and the parallel badge', async () => {
    fetchMock.mockResolvedValue({ declared: 'pipelines/ladder.ts', explanation: NESTED })
    const wrapper = mount(ExplainPanel, {
      props: { declared: 'pipelines/ladder.ts' },
    })
    await flushPromises()

    const parallel = wrapper.get('[data-testid="explain-parallel-ladder-1"]')
    expect(parallel.text()).toBe('parallel')
    expect(parallel.attributes('title')).toBe('branches run in parallel')

    const nested = wrapper.get('[data-testid="explain-nested-ladder-1-branch-a"]')
    expect(nested.text()).toBe('nested')
    expect(wrapper.get('[data-testid="explain-pipeline-ladder-1-branch-a"]').text()).toContain(
      'branch-a',
    )
    const flat = wrapper.get('[data-testid="explain-step-ladder-1-branch-a-1"]')
    expect(flat.text()).toContain('flatmap')
    expect(flat.text()).toContain('fan out 1 → N using callback')
    expect(flat.text()).toContain('1 → N')
    wrapper.unmount()
  })

  it('closes with the close button and with Escape', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="explain-close"]').trigger('click')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))

    expect(wrapper.emitted('close')).toHaveLength(2)
    wrapper.unmount()
  })

  it('shows the error with a Retry button that refetches', async () => {
    fetchMock.mockRejectedValueOnce(new Error('HTTP 500'))
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.get('[data-testid="explain-error"]').text()).toContain('HTTP 500')

    await wrapper.get('[data-testid="explain-retry"]').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="explain-content"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('requests a partial explanation and shows the scoped note', async () => {
    const scoped: PipelineExplanation = {
      ...EXPLANATION,
      target: { pipelineId: 'normalize', stepIndex: 1 },
      runnable: {
        ...EXPLANATION.runnable,
        pipelineCount: 1,
        pipelines: EXPLANATION.runnable.pipelines.slice(0, 1),
      },
    }
    fetchMock.mockResolvedValue({ declared: 'pipelines/normalization.ts', explanation: scoped })
    const wrapper = mount(ExplainPanel, {
      props: {
        declared: 'pipelines/normalization.ts',
        target: { pipelineName: 'normalize', stepIndex: 1 },
      },
    })
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('pipelines/normalization.ts', {
      pipelineName: 'normalize',
      stepIndex: 1,
    })
    expect(wrapper.get('[data-testid="explain-scope"]').text()).toBe('up to step 1')
    expect(wrapper.get('[data-testid="explain-summary"]').text()).toContain('up to step 1')
    wrapper.unmount()
  })

  it('prefers the server-clamped step index in the scoped note', async () => {
    const clamped: PipelineExplanation = {
      ...EXPLANATION,
      target: { pipelineId: 'normalize', stepIndex: 3 },
    }
    fetchMock.mockResolvedValue({ declared: 'pipelines/normalization.ts', explanation: clamped })
    const wrapper = mount(ExplainPanel, {
      props: {
        declared: 'pipelines/normalization.ts',
        target: { pipelineName: 'normalize', stepIndex: 42 },
      },
    })
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('pipelines/normalization.ts', {
      pipelineName: 'normalize',
      stepIndex: 42,
    })
    expect(wrapper.get('[data-testid="explain-scope"]').text()).toBe('up to step 3')
    wrapper.unmount()
  })

  it('loads another target through a remount, not a prop watch', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    wrapper.unmount()

    const scoped = mountPanel({ target: { stepIndex: 2 } })
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenLastCalledWith('pipelines/normalization.ts', { stepIndex: 2 })
    scoped.unmount()
  })

  it('keeps the full-model request when the target is null', async () => {
    const wrapper = mount(ExplainPanel, {
      props: { declared: 'pipelines/normalization.ts', target: null },
    })
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('pipelines/normalization.ts')
    expect(wrapper.find('[data-testid="explain-scope"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('cycles the drawer width from md to xl (half screen)', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.get('[data-testid="explain-panel"] aside').classes()).toContain('w-[480px]')
    await wrapper.get('[data-testid="drawer-size-toggle"]').trigger('click')

    const aside = wrapper.get('[data-testid="explain-panel"] aside')
    expect(aside.classes()).toContain('w-1/2')
    expect(aside.attributes('data-drawer-size')).toBe('xl')
    wrapper.unmount()
  })

  it('releases the Escape listener when it is unmounted', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    const closes = wrapper.emitted('close')
    expect(closes).toHaveLength(1)

    // The parent unmounts the drawer to close it (T469), so the global listener must go with it.
    wrapper.unmount()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(closes).toHaveLength(1)
  })
})
