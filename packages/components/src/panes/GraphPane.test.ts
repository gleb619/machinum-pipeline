import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { PipelineGraph } from '../graph/api'
import { fetchPipelineGraph } from '../graph/api'
import GraphPane from './GraphPane.vue'

vi.mock('@vue-flow/core', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    VueFlow: defineComponent({
      name: 'VueFlow',
      props: {
        nodes: { type: Array, default: () => [] },
        edges: { type: Array, default: () => [] },
      },
      setup(_props, { slots }) {
        return () => h('div', { 'data-testid': 'vue-flow' }, slots.default?.())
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
    nodeTypes: {
      source: Stub,
      tool: Stub,
      flatMap: Stub,
      tap: Stub,
      subflow: Stub,
      fork: Stub,
      target: Stub,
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
  }),
}))

vi.mock('../graph/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../graph/api')>()
  return { ...actual, fetchPipelineGraph: vi.fn() }
})

const fetchMock = vi.mocked(fetchPipelineGraph)

function graph(name: string, kinds: PipelineGraph['nodes'][number]['kind'][]): PipelineGraph {
  return {
    name,
    nodes: kinds.map((kind, index) => ({
      id: `${name}#${index + 1}`,
      kind,
      name: kind,
      step: kind === 'flatMap' ? 'flatmap' : kind,
    })),
    edges: [],
  }
}

const BARE = graph('practical-extract-en', ['source', 'target'])
const STATS = graph('practical-stats', ['source', 'subflow', 'subflow', 'target'])
const SPLIT = graph('practical-split', ['source', 'subflow', 'subflow', 'target'])

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  fetchMock.mockReset()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('GraphPane process selection', () => {
  it('defaults to the first graph with real work and lists every pipeline', async () => {
    fetchMock.mockResolvedValue({
      declared: 'pipelines/normalization.ts',
      pipelines: [BARE, STATS, SPLIT],
    })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/normalization.ts' } })
    await settle()

    const select = wrapper.get('[data-testid="graph-pipeline-select"]')
    expect((select.element as HTMLSelectElement).value).toBe('practical-stats')
    expect(select.findAll('option').map((option) => option.text())).toEqual([
      'practical-extract-en',
      'practical-stats',
      'practical-split',
    ])
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('4 nodes')
    expect(wrapper.find('[data-testid="graph-header"]').exists()).toBe(true)
  })

  it('switches the rendered graph through the selector', async () => {
    fetchMock.mockResolvedValue({
      declared: 'pipelines/normalization.ts',
      pipelines: [BARE, STATS, SPLIT],
    })
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/normalization.ts' } })
    await settle()

    await wrapper.get('[data-testid="graph-pipeline-select"]').setValue('practical-split')
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('4 nodes')

    await wrapper.get('[data-testid="graph-pipeline-select"]').setValue('practical-extract-en')
    expect(wrapper.get('[data-testid="graph-node-count"]').text()).toBe('2 nodes')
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
