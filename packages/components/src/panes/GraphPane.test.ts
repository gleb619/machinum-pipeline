import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { PipelineGraph, PipelineGraphNode } from '../graph/api'
import { ALL_PIPELINES, fetchPipelineGraph } from '../graph/api'
import GraphPane from './GraphPane.vue'
vi.mock('@vue-flow/core', async () => {
  const { defineComponent, h, onMounted } = await import('vue')
  return {
    VueFlow: defineComponent({
      name: 'VueFlow',
      props: {
        nodes: { type: Array, default: () => [] },
        edges: { type: Array, default: () => [] },
      },
      emits: ['node-click', 'nodes-initialized', 'node-drag-stop'],
      setup(props, { slots, emit }) {
        onMounted(() => emit('nodes-initialized'))
        return () =>
          h(
            'div',
            {
              'data-testid': 'vue-flow',
              'data-edges': JSON.stringify(
                (props.edges as Array<{ animated?: boolean }>).map((edge) => ({
                  animated: edge.animated,
                })),
              ),
            },
            [
              ...(
                props.nodes as Array<{
                  id: string
                  class?: string
                  data?: Record<string, unknown>
                }>
              ).map((node) =>
                h(
                  'button',
                  {
                    'data-testid': `node-${node.id}`,
                    'data-id': node.id,
                    class: node.class,
                    'data-run-state': node.data?.runState,
                    onClick: () => emit('node-click', { node }),
                  },
                  node.id,
                ),
              ),
              slots.default?.(),
            ],
          )
      },
    }),
    useVueFlow: () => ({ fitView: vi.fn().mockResolvedValue(undefined) }),
  }
})
vi.mock('@vue-flow/background', async () => {
  const { defineComponent, h } = await import('vue')
  return { Background: defineComponent({ name: 'Background', setup: () => () => h('div') }) }
})
vi.mock('@vue-flow/controls', async () => {
  const { defineComponent, h } = await import('vue')
  return { Controls: defineComponent({ name: 'Controls', setup: () => () => h('div') }) }
})
vi.mock('@vue-flow/minimap', async () => {
  const { defineComponent, h } = await import('vue')
  return { MiniMap: defineComponent({ name: 'MiniMap', setup: () => () => h('div') }) }
})
vi.mock('../graph/nodes', async () => {
  const { defineComponent, h } = await import('vue')
  const Stub = defineComponent({ name: 'StepNode', setup: () => () => h('div') })
  return {
    KIND_BADGE: {
      source: 'badge-source',
      tool: 'badge-tool',
      flatMap: 'badge-flat',
      tap: 'badge-tap',
      subflow: 'badge-subflow',
      fork: 'badge-fork',
      target: 'badge-target',
      events: 'badge-events',
    },
    nodeTypes: {
      source: Stub,
      tool: Stub,
      flatMap: Stub,
      tap: Stub,
      subflow: Stub,
      fork: Stub,
      target: Stub,
      events: Stub,
      lane: Stub,
    },
    toStepNodeData: (node: unknown) => node,
  }
})
vi.mock('../graph/layout', () => ({
  DEFAULT_NODE_WIDTH: 120,
  DEFAULT_NODE_HEIGHT: 40,
  createPositionCache: () => new Map(),
  layoutWithCache: (nodes: Array<{ id: string }>) => ({
    nodes: nodes.map((node, index) => ({ id: node.id, position: { x: index * 100, y: 0 } })),
    edges: [],
    width: nodes.length * 120,
    height: 40,
  }),
  computeDagreLayout: (nodes: Array<{ id: string }>) => ({
    nodes: nodes.map((node, index) => ({ ...node, position: { x: index * 100, y: 0 } })),
    edges: [],
    width: nodes.length * 120,
    height: 40,
  }),
}))
vi.mock('../graph/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../graph/api')>()
  return { ...actual, fetchPipelineGraph: vi.fn() }
})
const fetchMock = vi.mocked(fetchPipelineGraph)
function graph(
  name: string,
  kinds: PipelineGraph['nodes'][number]['kind'][],
  details: Record<number, Partial<PipelineGraphNode>> = {},
): PipelineGraph {
  return {
    name,
    nodes: kinds.map((kind, index) => ({
      id: `${name}#${index + 1}`,
      kind,
      name: kind,
      step: kind === 'flatMap' ? 'flatmap' : kind,
      ...(details[index + 1] ?? {}),
    })),
    edges: kinds.slice(1).map((_, index) => ({
      source: `${name}#${index + 1}`,
      target: `${name}#${index + 2}`,
    })),
  }
}
const DEFAULT_JSON = '{\n  "item": null,\n  "meta": {},\n  "variables": {}\n}'
const BARE = graph('practical-extract-en', ['source', 'target'])
const STATS = graph('practical-stats', ['source', 'tool', 'subflow', 'target'], {
  2: {
    name: 'chapterValidator',
    description: 'Validates every chapter before the split.',
    uri: 'mock://in',
    retry: { strategy: 'exp', max: 3, backoffMs: 100 },
    onError: 'dead-letter',
    concurrency: 2,
    cacheable: true,
    idempotent: true,
    version: '1.4.0',
    annotations: [
      { kind: 'tool', id: 'chapter-validator', name: 'chapterValidator' },
      { kind: 'useCase', id: 'UC12', description: 'Validate chapters' },
    ],
  },
})
const SPLIT = graph('practical-split', ['source', 'subflow', 'subflow', 'target'])
const NORMALIZATION = { declared: 'pipelines/normalization.ts', pipelines: [BARE, STATS, SPLIT] }
async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}
const scrollIntoView = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  scrollIntoView.mockClear()
})
afterEach(() => {
  vi.clearAllMocks()
})
describe('GraphPane process selection', () => {
  it('defaults to the aggregate All pipelines lane view for a process', async () => {
    fetchMock.mockResolvedValue(NORMALIZATION)
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/normalization.ts' } })
    await settle()
    const select = wrapper.get('[data-testid="graph-pipeline-select"]')
    expect((select.element as HTMLSelectElement).value).toBe(ALL_PIPELINES)
    expect(select.findAll('option').map((option) => option.text())).toEqual([
      'All pipelines (3)',
      'practical-extract-en',
      'practical-stats',
      'practical-split',
    ])
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('10 nodes')
    expect(wrapper.find('[data-testid="graph-header"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="node-lane:0:practical-extract-en"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="node-lane:1:practical-stats"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="node-lane:2:practical-split"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="node-practical-stats::practical-stats#2"]').exists()).toBe(
      true,
    )
  })
  it('switches the rendered graph through the selector', async () => {
    fetchMock.mockResolvedValue(NORMALIZATION)
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/normalization.ts' } })
    await settle()
    await wrapper.get('[data-testid="graph-pipeline-select"]').setValue('practical-split')
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('4 nodes')
    expect(wrapper.find('[data-testid="node-lane:0:practical-extract-en"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="node-practical-split#1"]').exists()).toBe(true)
    await wrapper.get('[data-testid="graph-pipeline-select"]').setValue('practical-extract-en')
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('2 nodes')
    await wrapper.get('[data-testid="graph-pipeline-select"]').setValue(ALL_PIPELINES)
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('10 nodes')
  })
  it('locks a run flow to one pipeline and hides the selector', async () => {
    fetchMock.mockResolvedValue(NORMALIZATION)
    const wrapper = mount(GraphPane, {
      props: {
        declared: 'pipelines/normalization.ts',
        lockedPipeline: 'practical-split',
        hidePipelineSelector: true,
      },
    })
    await settle()
    expect(wrapper.find('[data-testid="graph-pipeline-select"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="graph-header"]').text()).toContain('practical-split')
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('4 nodes')
    expect(wrapper.find('[data-testid="node-practical-split#1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="node-lane:0:practical-extract-en"]').exists()).toBe(false)
  })
  it('hides the selector for a plain single-pipeline file', async () => {
    fetchMock.mockResolvedValue({ declared: 'pipelines/basic.ts', pipelines: [BARE] })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/basic.ts' } })
    await settle()
    expect(wrapper.find('[data-testid="graph-pipeline-select"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="graph-header"]').text()).toContain('practical-extract-en')
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('2 nodes')
  })
  it('surfaces a failed graph request with a retry control', async () => {
    fetchMock.mockRejectedValue(new Error('graph exploded'))
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/basic.ts' } })
    await settle()
    expect(wrapper.get('[role="alert"]').text()).toContain('graph exploded')
    expect(wrapper.text()).toContain('Retry')
  })
})
const TOOL_RESULT = {
  id: 'tool-abc',
  toolName: 'chapterValidator',
  pipelineId: 'demo',
  output: {},
  durationMs: 12,
  logs: [],
}
describe('GraphPane node details and actions', () => {
  async function openDetails(extraProps: Record<string, unknown> = {}) {
    fetchMock.mockResolvedValue(NORMALIZATION)
    const wrapper = mount(GraphPane, {
      props: { declared: 'pipelines/normalization.ts', ...extraProps },
    })
    await settle()
    await wrapper.get('[data-testid="graph-pipeline-select"]').setValue('practical-stats')
    await wrapper.get('[data-testid="node-practical-stats#2"]').trigger('click')
    return wrapper
  }
  it('shows description, config, version and annotations', async () => {
    const wrapper = await openDetails()
    const details = wrapper.get('[data-testid="graph-details"]')
    expect(details.text()).toContain('chapterValidator')
    expect(details.text()).toContain('Validates every chapter before the split.')
    expect(details.text()).toContain('mock://in')
    expect(details.text()).toContain('exp · max 3 · backoff 100ms')
    expect(details.text()).toContain('dead-letter')
    expect(details.text()).toContain('cacheable · idempotent')
    expect(wrapper.get('[data-testid="graph-details-version"]').text()).toContain('1.4.0')
    const annotations = wrapper.get('[data-testid="graph-details-annotations"]')
    expect(annotations.text()).toContain('tool:chapterValidator')
    expect(annotations.text()).toContain('useCase:UC12')
    expect(wrapper.find('[data-testid="graph-annotation-tool-chapter-validator"]').exists()).toBe(
      true,
    )
    expect(wrapper.find('[data-testid="graph-annotation-useCase-UC12"]').exists()).toBe(true)
  })
  it('opens the run dialog and emits the parsed payload on submit', async () => {
    const wrapper = await openDetails()
    expect(wrapper.find('[data-testid="graph-run-dialog"]').exists()).toBe(false)
    await wrapper.get('[data-testid="graph-action-run"]').trigger('click')
    const dialog = wrapper.get('[data-testid="graph-run-dialog"]')
    expect(dialog.text()).toContain('Run chapterValidator v1.4.0')
    expect(wrapper.find('[data-testid="json-input-editor"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="graph-run-dialog-details"]').exists()).toBe(false)
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    expect(wrapper.emitted('run-tool')).toEqual([
      [{ pipelineName: 'practical-stats', toolName: 'chapterValidator', json: DEFAULT_JSON }],
    ])
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('waiting')
    await wrapper.setProps({ toolRunId: 'tool-abc', toolResult: TOOL_RESULT })
    expect(wrapper.get('[data-testid="graph-run-summary-tool"]').text()).toBe('chapterValidator')
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(true)
    await wrapper.get('[data-testid="graph-run-dialog-details"]').trigger('click')
    expect(wrapper.emitted('open-tool-run')).toEqual([['tool-abc']])
    await wrapper.setProps({ toolResult: null, toolError: 'kaboom: invalid chapter' })
    expect(wrapper.get('[data-testid="graph-run-dialog-error"]').text()).toContain('kaboom')
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(false)
    const again = wrapper.find('[data-testid="graph-run-dialog-again"]')
    if (again.exists()) await again.trigger('click')
    await wrapper.get('[data-testid="graph-run-dialog-close"]').trigger('click')
    await wrapper.get('[data-testid="node-practical-stats#1"]').trigger('click')
    await wrapper.get('[data-testid="graph-action-run"]').trigger('click')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    expect(wrapper.emitted('run-pipeline')).toHaveLength(1)
  })
  it('emits replay with the selected 1-based step index', async () => {
    const wrapper = await openDetails()
    await wrapper.get('[data-testid="graph-action-replay"]').trigger('click')
    expect(wrapper.emitted('replay-pipeline')).toEqual([
      [{ pipelineName: 'practical-stats', stopAfter: { stepIndex: 2 } }],
    ])
  })
  it('emits explain-target with the selected 1-based step index', async () => {
    const wrapper = await openDetails()
    await wrapper.get('[data-testid="graph-action-explain"]').trigger('click')
    expect(wrapper.emitted('explain-target')).toEqual([
      [{ stepIndex: 2, pipelineName: 'practical-stats' }],
    ])
  })
  it('hides the explain action while nothing is selected', async () => {
    fetchMock.mockResolvedValue(NORMALIZATION)
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/normalization.ts' } })
    await settle()
    expect(wrapper.find('[data-testid="graph-action-explain"]').exists()).toBe(false)
  })
  it('keeps tool-run payloads empty but replays a lane node in its own pipeline', async () => {
    fetchMock.mockResolvedValue(NORMALIZATION)
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/normalization.ts' } })
    await settle()
    await wrapper.get('[data-testid="node-practical-stats::practical-stats#2"]').trigger('click')
    expect(wrapper.get('[data-testid="graph-details"]').text()).toContain('practical-stats')
    await wrapper.get('[data-testid="graph-action-run"]').trigger('click')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    const run = wrapper.emitted('run-tool')
    expect(run).toHaveLength(1)
    expect(run?.[0]?.[0]).not.toHaveProperty('pipelineName')
    expect(run?.[0]?.[0]).toMatchObject({ toolName: 'chapterValidator' })
    await wrapper.get('[data-testid="graph-run-dialog-close"]').trigger('click')
    await wrapper.get('[data-testid="graph-action-replay"]').trigger('click')
    expect(wrapper.emitted('replay-pipeline')).toEqual([
      [{ pipelineName: 'practical-stats', stopAfter: { stepIndex: 2 } }],
    ])
  })
  it('targets the owning pipeline and step when replaying from the aggregate All view', async () => {
    fetchMock.mockResolvedValue(NORMALIZATION)
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/normalization.ts' } })
    await settle()
    await wrapper
      .get('[data-testid="node-practical-extract-en::practical-extract-en#1"]')
      .trigger('click')
    await wrapper.get('[data-testid="graph-action-replay"]').trigger('click')
    // Replay must pause after the clicked node inside its own pipeline — never run the
    // module's first export to completion.
    expect(wrapper.emitted('replay-pipeline')).toEqual([
      [{ pipelineName: 'practical-extract-en', stopAfter: { stepIndex: 1 } }],
    ])
  })
  it('explains the owning pipeline and step from the aggregate All view', async () => {
    fetchMock.mockResolvedValue(NORMALIZATION)
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/normalization.ts' } })
    await settle()
    await wrapper
      .get('[data-testid="node-practical-extract-en::practical-extract-en#1"]')
      .trigger('click')
    await wrapper.get('[data-testid="graph-action-explain"]').trigger('click')
    expect(wrapper.emitted('explain-target')).toEqual([
      [{ stepIndex: 1, pipelineName: 'practical-extract-en' }],
    ])
  })
  it('collapses the policy section until toggled and re-collapses on selection change', async () => {
    const wrapper = await openDetails()
    const toggle = wrapper.get('[data-testid="graph-policy-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-testid="graph-policy-body"]').exists()).toBe(false)
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('[data-testid="graph-policy-body"]').exists()).toBe(true)
    await wrapper.get('[data-testid="graph-policy-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="graph-policy-body"]').exists()).toBe(false)
    await wrapper.get('[data-testid="graph-policy-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="graph-policy-body"]').exists()).toBe(true)
    await wrapper.get('[data-testid="node-practical-stats#3"]').trigger('click')
    expect(wrapper.find('[data-testid="graph-policy-body"]').exists()).toBe(false)
  })
  it('shows the effective policy disabled until the per-node override is enabled', async () => {
    const wrapper = await openDetails()
    await wrapper.get('[data-testid="graph-policy-toggle"]').trigger('click')
    const override = wrapper.get('[data-testid="graph-policy-override"]')
    const max = wrapper.get('[data-testid="graph-policy-retry-max"]')
    const onError = wrapper.get('[data-testid="graph-policy-on-error"]')
    expect((override.element as HTMLInputElement).checked).toBe(false)
    expect((max.element as HTMLInputElement).disabled).toBe(true)
    expect((max.element as HTMLInputElement).value).toBe('3')
    expect((onError.element as HTMLSelectElement).value).toBe('dead-letter')
    await override.setValue(true)
    expect((max.element as HTMLInputElement).disabled).toBe(false)
    const first = wrapper.emitted('policy-change')?.at(-1)
    expect(first?.[0]).toEqual({
      nodeId: 'practical-stats#2',
      policy: {
        retry: { strategy: 'exp', max: 3, backoffMs: 100 },
        onError: 'dead-letter',
        concurrency: 2,
        override: true,
      },
    })
    await wrapper.get('[data-testid="graph-policy-retry-max"]').setValue('5')
    const latest = wrapper.emitted('policy-change')?.at(-1)
    expect(latest?.[0]).toMatchObject({
      nodeId: 'practical-stats#2',
      policy: { retry: { max: 5 }, override: true },
    })
  })
  it('keeps details until another node or the close button clears it', async () => {
    const wrapper = await openDetails()
    expect(wrapper.find('[data-testid="graph-details"]').exists()).toBe(true)
    await wrapper.get('[data-testid="graph-details-close"]').trigger('click')
    expect(wrapper.find('[data-testid="graph-details"]').exists()).toBe(false)
    await wrapper.get('[data-testid="node-practical-stats#2"]').trigger('click')
    expect(wrapper.find('[data-testid="graph-details"]').exists()).toBe(true)
  })
  it('still emits select-step for nodes that carry a source location', async () => {
    const located = graph('located', ['source', 'tool', 'target'], {
      2: { loc: { line: 12, column: 3 } },
    })
    fetchMock.mockResolvedValue({ declared: 'pipelines/x.ts', pipelines: [located] })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/x.ts' } })
    await settle()
    await wrapper.get('[data-testid="node-located#2"]').trigger('click')
    expect(wrapper.emitted('select-step')).toEqual([[{ line: 12, column: 3 }]])
  })
})
describe('GraphPane run dialog arguments', () => {
  it('renders one field per declared argument and emits string values', async () => {
    const args = graph('arg-pipe', ['source', 'tool', 'target'], {
      2: {
        name: 'translate',
        args: [
          {
            name: 'lang',
            target: 'meta',
            type: 'string',
            required: true,
            description: 'Language',
            default: 'en',
          },
          { name: 'strict', target: 'variable', description: 'Fail on warnings' },
        ],
      },
    })
    fetchMock.mockResolvedValue({ declared: 'pipelines/args.ts', pipelines: [args] })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/args.ts' } })
    await settle()
    await wrapper.get('[data-testid="node-arg-pipe#2"]').trigger('click')
    await wrapper.get('[data-testid="graph-action-run"]').trigger('click')
    expect(wrapper.find('[data-testid="json-input-editor"]').exists()).toBe(false)
    expect(
      (wrapper.get('[data-testid="graph-run-arg-lang"]').element as HTMLInputElement).value,
    ).toBe('en')
    await wrapper.get('[data-testid="graph-run-arg-lang"]').setValue('de')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    const emitted = wrapper.emitted('run-tool')
    expect(emitted).toHaveLength(1)
    const payload = emitted?.[0]?.[0] as { pipelineName?: string; toolName: string; json: string }
    expect(payload.pipelineName).toBe('arg-pipe')
    expect(payload.toolName).toBe('translate')
    expect(JSON.parse(payload.json)).toEqual({
      meta: { lang: 'de' },
      variables: [{ name: 'strict', value: '' }],
    })
  })
})
const FORK = graph('pipe04-forks', ['source', 'fork', 'target'], {
  2: {
    name: 'fork',
    branches: ['translate', 'summarize', 'review'].map((branch) => ({
      name: branch,
      pipelineId: branch,
      entry: `pipe04-forks#2::${branch}#1`,
      exit: `pipe04-forks#2::${branch}#1`,
      nodes: [
        {
          id: `pipe04-forks#2::${branch}#1`,
          kind: 'tool' as const,
          name: `${branch}Tool`,
          step: 'tool',
        },
      ],
      edges: [],
    })),
  },
})
describe('GraphPane fork branches', () => {
  it('renders one node per branch and counts them in the header', async () => {
    fetchMock.mockResolvedValue({ declared: 'pipelines/pipe04-forks.ts', pipelines: [FORK] })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/pipe04-forks.ts' } })
    await settle()
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('6 nodes')
    for (const branch of ['translate', 'summarize', 'review']) {
      expect(wrapper.find(`[data-testid="node-pipe04-forks#2::${branch}#1"]`).exists()).toBe(true)
    }
  })
  it('exposes the branch pipeline when a branch node is selected', async () => {
    fetchMock.mockResolvedValue({ declared: 'pipelines/pipe04-forks.ts', pipelines: [FORK] })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/pipe04-forks.ts' } })
    await settle()
    expect(wrapper.find('[data-testid="graph-details"]').exists()).toBe(false)
    await wrapper.get('[data-testid="node-pipe04-forks#2::translate#1"]').trigger('click')
    const details = wrapper.get('[data-testid="graph-details"]')
    expect(details.text()).toContain('translateTool')
    expect(wrapper.get('[data-testid="graph-details-branch"]').text()).toContain('translate')
    expect(wrapper.get('[data-testid="graph-action-run"]').attributes('title')).toBe(
      'Run translate',
    )
    await wrapper.get('[data-testid="node-pipe04-forks#2::review#1"]').trigger('click')
    expect(wrapper.get('[data-testid="graph-details-branch"]').text()).toContain('review')
    expect(wrapper.get('[data-testid="graph-action-run"]').attributes('title')).toBe('Run review')
    // Branch indexes are local to the branch pipeline: the server cannot trim by them.
    expect(wrapper.get('[data-testid="graph-action-explain"]').attributes('disabled')).toBeDefined()
  })
  it('summarises the parallel branches when the fork node is selected', async () => {
    fetchMock.mockResolvedValue({ declared: 'pipelines/pipe04-forks.ts', pipelines: [FORK] })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/pipe04-forks.ts' } })
    await settle()
    await wrapper.get('[data-testid="node-pipe04-forks#2"]').trigger('click')
    const summary = wrapper.get('[data-testid="graph-details-fork"]').text()
    expect(summary).toContain('3 parallel')
    expect(summary).toContain('translate')
    expect(summary).toContain('review')
  })
})
const CONTAINER = graph('pipe-container', ['source', 'subflow', 'target'], {
  2: {
    name: 'chapters',
    step: 'batch',
    container: {
      name: 'inner',
      pipelineId: 'inner',
      mode: 'batch',
      size: 5,
      entry: 'pipe-container#2::inner#1',
      exit: 'pipe-container#2::inner#2',
      nodes: [
        { id: 'pipe-container#2::inner#1', kind: 'tool', name: 'load', step: 'tool' },
        { id: 'pipe-container#2::inner#2', kind: 'tool', name: 'save', step: 'tool' },
      ],
      edges: [{ source: 'pipe-container#2::inner#1', target: 'pipe-container#2::inner#2' }],
    },
  },
})
describe('GraphPane subflow/batch containers', () => {
  it('draws one selectable group box with parented children', async () => {
    fetchMock.mockResolvedValue({ declared: 'pipelines/container.ts', pipelines: [CONTAINER] })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/container.ts' } })
    await settle()
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('4 nodes')
    expect(wrapper.find('[data-testid="node-group:pipe-container#2"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="node-pipe-container#2"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="node-pipe-container#2::inner#1"]').exists()).toBe(true)
    const rendered = wrapper.getComponent({ name: 'VueFlow' }).props('nodes') as Array<
      Record<string, unknown>
    >
    const group = rendered.find((node) => node.id === 'group:pipe-container#2')
    expect(group?.type).toBe('group')
    expect(group?.label).toBe('inner · batch size 5')
    expect(group?.data).toMatchObject({ testid: 'graph-container-pipe-container#2' })
    const child = rendered.find((node) => node.id === 'pipe-container#2::inner#1')
    expect(child).toMatchObject({
      parentId: 'group:pipe-container#2',
      extent: 'parent',
    })
    const edges = wrapper.getComponent({ name: 'VueFlow' }).props('edges') as Array<
      Record<string, unknown>
    >
    expect(edges.map((edge) => `${edge.source}->${edge.target}`).sort()).toEqual(
      [
        'pipe-container#1->pipe-container#2::inner#1',
        'pipe-container#2::inner#1->pipe-container#2::inner#2',
        'pipe-container#2::inner#2->pipe-container#3',
      ].sort(),
    )
  })
  it('shows the container details when the group box is selected', async () => {
    fetchMock.mockResolvedValue({ declared: 'pipelines/container.ts', pipelines: [CONTAINER] })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/container.ts' } })
    await settle()
    await wrapper.get('[data-testid="node-group:pipe-container#2"]').trigger('click')
    const details = wrapper.get('[data-testid="graph-details"]')
    expect(details.text()).toContain('chapters')
    expect(wrapper.get('[data-testid="graph-details-container"]').text()).toContain(
      'inner · batch size 5',
    )
    expect(wrapper.get('[data-testid="graph-details-container"]').text()).toContain('2 steps')
  })
})
