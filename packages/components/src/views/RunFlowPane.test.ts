import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { RunNodeState } from '../lib/run-detail'
import RunFlowPane from './RunFlowPane.vue'

vi.mock('../panes/GraphPane.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'GraphPaneStub',
      props: {
        declared: { type: String, default: '' },
        initialPipeline: { type: String, default: null },
        runStates: { type: Object, default: () => ({}) },
        focusStepId: { type: String, default: null },
        readOnly: { type: Boolean, default: false },
      },
      setup(props) {
        return () =>
          h('div', {
            'data-testid': 'graph-stub',
            'data-declared': props.declared,
            'data-pipeline': props.initialPipeline ?? '',
            'data-focus': props.focusStepId ?? '',
            'data-states': JSON.stringify(props.runStates),
            'data-readonly': String(props.readOnly),
          })
      },
    }),
  }
})

const STATES: Record<string, RunNodeState> = {
  'demo#1': 'done',
  'demo#2': 'running',
  'demo#3': 'pending',
}

describe('RunFlowPane', () => {
  it('preselects the run pipeline in the graph', () => {
    const wrapper = mount(RunFlowPane, {
      props: { pipelineFile: 'pipelines/demo.ts', pipelineId: 'demo' },
    })
    expect(wrapper.get('[data-testid="graph-stub"]').attributes('data-pipeline')).toBe('demo')
  })

  it('renders a read-only graph for the run pipeline file', () => {
    const wrapper = mount(RunFlowPane, {
      props: {
        pipelineFile: 'pipelines/demo.ts',
        runStates: STATES,
        focusStepId: 'demo#2',
      },
    })

    const graph = wrapper.get('[data-testid="graph-stub"]')
    expect(graph.attributes('data-declared')).toBe('pipelines/demo.ts')
    expect(graph.attributes('data-focus')).toBe('demo#2')
    expect(graph.attributes('data-readonly')).toBe('true')
    expect(JSON.parse(graph.attributes('data-states') ?? '{}')).toEqual(STATES)
    expect(wrapper.get('[data-testid="run-flow-summary"]').text()).toContain('running: 1')
  })

  it('explains when the run does not name its pipeline file', () => {
    const wrapper = mount(RunFlowPane, { props: { pipelineFile: null } })

    expect(wrapper.find('[data-testid="graph-stub"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="run-flow-empty"]').text()).toContain('pipeline file')
  })

  it('omits the state summary when no checkpoint states exist', () => {
    const wrapper = mount(RunFlowPane, { props: { pipelineFile: 'pipelines/demo.ts' } })
    expect(wrapper.find('[data-testid="run-flow-summary"]').exists()).toBe(false)
  })
})
