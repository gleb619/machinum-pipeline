import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue'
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
      setup(props, { slots, emit }) {
        onMounted(() => emit('nodes-initialized'))
        return () =>
          h('div', { 'data-testid': 'vue-flow' }, [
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
const PIPELINE: PipelineGraph = {
  name: 'practical-extract-en',
  nodes: [
    { id: 'practical-extract-en#1', kind: 'source', name: 'source', step: 'source' },
    { id: 'practical-extract-en#2', kind: 'tool', name: 'tool', step: 'tool' },
    { id: 'practical-extract-en#3', kind: 'target', name: 'target', step: 'target' },
  ],
  edges: [
    { source: 'practical-extract-en#1', target: 'practical-extract-en#2' },
    { source: 'practical-extract-en#2', target: 'practical-extract-en#3' },
  ],
}
const STEPS = [
  { id: 'source-source-1', index: 1 },
  { id: 'tool-word-counter-2', index: 2 },
  { id: 'target-target-3', index: 3 },
]
const scrollIntoView = vi.fn()

/** The element the pane handed to `scrollIntoView` (last call). */
function scrolledNode(): HTMLElement | undefined {
  return scrollIntoView.mock.contexts.at(-1) as HTMLElement | undefined
}

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ declared: 'pipelines/basic.ts', pipelines: [PIPELINE] })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  scrollIntoView.mockClear()
})
afterEach(() => {
  vi.clearAllMocks()
})

describe('GraphPane run overlay (engine ids → graph ids)', () => {
  it('paints states that arrive keyed by engine step ids and hides actions when read-only', async () => {
    const wrapper = mount(GraphPane, {
      props: {
        declared: 'pipelines/basic.ts',
        readOnly: true,
        focusStepId: 'tool-word-counter-2',
        runStates: {
          'source-source-1': 'done',
          'tool-word-counter-2': 'running',
          'target-target-3': 'pending',
        },
        steps: STEPS,
      },
    })
    await settle()
    const first = wrapper.get('[data-testid="node-practical-extract-en#1"]')
    const second = wrapper.get('[data-testid="node-practical-extract-en#2"]')
    const third = wrapper.get('[data-testid="node-practical-extract-en#3"]')
    expect(first.classes()).toEqual(['run-state--done'])
    expect(first.attributes('data-run-state')).toBe('done')
    expect(second.classes()).toEqual(expect.arrayContaining(['run-state--running', 'run-focus']))
    expect(third.classes()).toEqual(['run-state--pending'])

    await second.trigger('click')
    expect(wrapper.find('[data-testid="graph-details"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="graph-action-run"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-action-replay"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-action-explain"]').exists()).toBe(false)
    expect(wrapper.emitted('select-node')).toEqual([
      [{ nodeId: 'practical-extract-en#2', name: 'tool', kind: 'tool' }],
    ])
  })

  it('scrolls to the graph node when the Info pane focuses an engine step id', async () => {
    const wrapper = mount(GraphPane, {
      props: {
        declared: 'pipelines/basic.ts',
        readOnly: true,
        focusStepId: 'tool-word-counter-2',
        runStates: { 'source-source-1': 'done', 'tool-word-counter-2': 'done' },
        steps: STEPS,
      },
    })
    await settle()
    expect(scrolledNode()?.getAttribute('data-id')).toBe('practical-extract-en#2')

    wrapper.vm.setRunOverlay({
      focusStepId: 'target-target-3',
      runStates: { 'source-source-1': 'done', 'tool-word-counter-2': 'done' },
      steps: STEPS,
    })
    wrapper.vm.scrollToStep('target-target-3')
    await settle()
    expect(scrolledNode()?.getAttribute('data-id')).toBe('practical-extract-en#3')
  })

  it('repaints run states when setRunOverlay replaces the overlay', async () => {
    const wrapper = mount(GraphPane, { props: { declared: 'pipelines/basic.ts', readOnly: true } })
    await settle()

    wrapper.vm.setRunOverlay({
      runStates: { 'source-source-1': 'done', 'tool-word-counter-2': 'running' },
      steps: STEPS,
    })
    await settle()

    expect(wrapper.get('[data-testid="node-practical-extract-en#1"]').classes()).toEqual([
      'run-state--done',
    ])
    expect(wrapper.get('[data-testid="node-practical-extract-en#2"]').classes()).toEqual(
      expect.arrayContaining(['run-state--running']),
    )
  })

  it('selects a run-flow node without opening the step inspector', async () => {
    const wrapper = mount(GraphPane, {
      props: {
        declared: 'pipelines/basic.ts',
        readOnly: true,
        runStates: { 'source-source-1': 'done', 'tool-word-counter-2': 'done' },
        steps: STEPS,
      },
    })
    await settle()

    await wrapper.get('[data-testid="node-practical-extract-en#2"]').trigger('click')
    expect(wrapper.find('[data-testid="graph-details"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="graph-details"]').text()).toContain('tool')
    expect(wrapper.emitted('select-node')).toEqual([
      [{ nodeId: 'practical-extract-en#2', name: 'tool', kind: 'tool' }],
    ])
    // Selection alone never opens the drawer: the panel's Details button owns that.
    expect(wrapper.emitted('open-details')).toBeUndefined()
  })

  it('opens the step inspector from the details panel once, with the engine step id', async () => {
    const wrapper = mount(GraphPane, {
      props: {
        declared: 'pipelines/basic.ts',
        readOnly: true,
        runStates: { 'source-source-1': 'done', 'tool-word-counter-2': 'done' },
        steps: STEPS,
      },
    })
    await settle()

    await wrapper.get('[data-testid="node-practical-extract-en#2"]').trigger('click')
    const open = wrapper.get('[data-testid="graph-details-open"]')
    expect(open.attributes('disabled')).toBeUndefined()
    expect(open.text()).toBe('Details')
    await open.trigger('click')
    expect(wrapper.emitted('open-details')).toEqual([
      [
        {
          nodeId: 'practical-extract-en#2',
          stepId: 'tool-word-counter-2',
          pipelineName: 'practical-extract-en',
        },
      ],
    ])
  })

  it('disables Details on an editor graph that has no run trace', async () => {
    const wrapper = mount(GraphPane, {
      props: { declared: 'pipelines/basic.ts' },
    })
    await settle()

    await wrapper.get('[data-testid="node-practical-extract-en#2"]').trigger('click')
    const open = wrapper.get('[data-testid="graph-details-open"]')
    expect(open.attributes('disabled')).toBeDefined()
    await open.trigger('click')
    expect(wrapper.emitted('open-details')).toBeUndefined()
  })

  it('selects a keyboard-focused node with Enter or Space, still without the drawer', async () => {
    const wrapper = mount(GraphPane, {
      props: {
        declared: 'pipelines/basic.ts',
        readOnly: true,
        runStates: { 'tool-word-counter-2': 'done' },
        steps: STEPS,
      },
    })
    await settle()

    const second = wrapper.get('[data-testid="node-practical-extract-en#2"]')
    await second.trigger('keydown', { key: 'Enter' })
    expect(wrapper.find('[data-testid="graph-details"]').exists()).toBe(true)
    await wrapper.get('[data-testid="graph-details-close"]').trigger('click')
    await second.trigger('keydown', { key: ' ' })
    expect(wrapper.find('[data-testid="graph-details"]').exists()).toBe(true)
    expect(wrapper.emitted('open-details')).toBeUndefined()
  })

  it('falls back to the engine id seq for runs recorded before the trace existed', async () => {
    const wrapper = mount(GraphPane, {
      props: {
        declared: 'pipelines/basic.ts',
        readOnly: true,
        runStates: { 'source-source-1': 'done', 'target-target-3': 'failed' },
      },
    })
    await settle()
    expect(wrapper.get('[data-testid="node-practical-extract-en#1"]').classes()).toEqual([
      'run-state--done',
    ])
    expect(wrapper.get('[data-testid="node-practical-extract-en#3"]').classes()).toEqual([
      'run-state--failed',
    ])
    expect(wrapper.get('[data-testid="node-practical-extract-en#2"]').classes()).toEqual([])
  })
})

describe('GraphPane KeepAlive lifecycle', () => {
  it('drops the Vue Flow canvas on deactivate and remounts from the plain snapshot', async () => {
    const show = ref(true)
    const host = mount(
      defineComponent({
        setup() {
          return () =>
            h(KeepAlive, null, {
              default: () =>
                show.value ? h(GraphPane, { declared: 'pipelines/basic.ts' }) : h('div'),
            })
        },
      }),
    )
    await settle()
    expect(host.find('[data-testid="vue-flow"]').exists()).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Tab switched away: the pane stays cached, the flow instance does not.
    show.value = false
    await settle()
    expect(host.find('[data-testid="vue-flow"]').exists()).toBe(false)

    // Tab switched back: cheap remount from the retained node/edge arrays, no refetch.
    show.value = true
    await settle()
    expect(host.find('[data-testid="vue-flow"]').exists()).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(host.find('[data-testid="node-practical-extract-en#2"]').exists()).toBe(true)
  })
})
