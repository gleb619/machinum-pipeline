import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { PipelineGraph } from '../graph/api'
import { fetchPipelineGraph } from '../graph/api'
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
      setup(props, { emit }) {
        onMounted(() => emit('nodes-initialized'))
        return () =>
          h('div', { 'data-testid': 'vue-flow' }, [
            ...(props.nodes as Array<{ id: string }>).map((node) =>
              h('button', { 'data-testid': `node-${node.id}`, 'data-id': node.id }, node.id),
            ),
            ...(props.edges as Array<{ source: string; target: string }>).map((edge) =>
              h('span', { 'data-edge': `${edge.source}->${edge.target}` }),
            ),
          ])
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
      source: 'b',
      tool: 'b',
      flatMap: 'b',
      tap: 'b',
      subflow: 'b',
      fork: 'b',
      target: 'b',
      events: 'b',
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
      group: Stub,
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

/** pipe07 shape: a stage container holding a batch container with six child steps. */
const CHILD = ['a', 'b', 'c'].map((suffix, index) => ({
  id: `root#2::stage#1::batch#2::child#${index + 1}`,
  kind: 'tool' as const,
  name: suffix,
  step: 'tool' as const,
}))
const GRAPH: PipelineGraph = {
  name: 'root',
  nodes: [
    { id: 'root#1', kind: 'source', name: 'source', step: 'source' },
    {
      id: 'root#2',
      kind: 'subflow',
      name: 'stage',
      step: 'subflow',
      container: {
        name: 'stage',
        pipelineId: 'stage',
        mode: 'subflow',
        entry: 'root#2::stage#1',
        exit: 'root#2::stage#2',
        nodes: [
          { id: 'root#2::stage#1', kind: 'source', name: 'src', step: 'source' },
          {
            id: 'root#2::stage#2',
            kind: 'subflow',
            name: 'batch',
            step: 'batch',
            container: {
              name: 'child',
              pipelineId: 'child',
              mode: 'batch',
              size: 100_000,
              entry: CHILD[0]?.id ?? '',
              exit: CHILD[2]?.id ?? '',
              nodes: CHILD,
              edges: [
                { source: CHILD[0]?.id ?? '', target: CHILD[1]?.id ?? '' },
                { source: CHILD[1]?.id ?? '', target: CHILD[2]?.id ?? '' },
              ],
            },
          },
        ],
        edges: [{ source: 'root#2::stage#1', target: 'root#2::stage#2' }],
      },
    },
  ],
  edges: [{ source: 'root#1', target: 'root#2' }],
}

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ declared: 'pipelines/pipe07.ts', pipelines: [GRAPH] })
})
afterEach(() => {
  vi.clearAllMocks()
})

describe('GraphPane nested containers', () => {
  it('routes the stage edge into the batch child entry instead of a group self-loop', async () => {
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/pipe07.ts' } })
    await settle()

    const edges = wrapper.findAll('[data-edge]').map((edge) => edge.attributes('data-edge'))
    // Vue Flow places a child by its own id (parentId supplies the offset); the outer edge keeps
    // the stage entry as its target.
    expect(edges).toContain('root#1->root#2::stage#1')
    // The stage edge enters the batch's first child, not the flattened batch owner.
    expect(edges).toContain(`root#2::stage#1->${CHILD[0]?.id}`)
    // Intra-group edges keep the child ids; collapsing them to the group made a self-loop.
    expect(edges).toContain(`${CHILD[0]?.id}->${CHILD[1]?.id}`)
    expect(edges).toContain(`${CHILD[1]?.id}->${CHILD[2]?.id}`)
    expect(
      edges.some(
        (edge) => edge?.startsWith('group:') && edge.split('->')[0] === edge.split('->')[1],
      ),
    ).toBe(false)
    wrapper.unmount()
  })

  it('draws the nested children but not the flattened batch owner', async () => {
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/pipe07.ts' } })
    await settle()

    expect(wrapper.find('[data-testid="node-root#2::stage#2"]').exists()).toBe(false)
    for (const child of CHILD) {
      expect(wrapper.find(`[data-testid="node-${child.id}"]`).exists()).toBe(true)
    }
    wrapper.unmount()
  })
})
