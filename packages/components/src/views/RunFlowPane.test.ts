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
        lockedPipeline: { type: String, default: null },
        hidePipelineSelector: { type: Boolean, default: false },
        runStates: { type: Object, default: () => ({}) },
        focusStepId: { type: String, default: null },
        readOnly: { type: Boolean, default: false },
      },
      emits: ['select-node', 'open-details'],
      setup(props, { emit, expose }) {
        expose({ setRunOverlay: vi.fn(), scrollToStep: vi.fn() })
        return () =>
          h(
            'div',
            {
              'data-testid': 'graph-stub',
              'data-declared': props.declared,
              'data-pipeline': props.initialPipeline ?? '',
              'data-locked': props.lockedPipeline ?? '',
              'data-selector-hidden': String(props.hidePipelineSelector),
              'data-focus': props.focusStepId ?? '',
              'data-states': JSON.stringify(props.runStates),
              'data-readonly': String(props.readOnly),
              onClick: () => emit('select-node', { nodeId: 'demo#2', name: 'tool', kind: 'tool' }),
            },
            [
              h(
                'button',
                {
                  'data-testid': 'graph-details-open-stub',
                  onClick: (event: MouseEvent) => {
                    event.stopPropagation()
                    emit('open-details', {
                      nodeId: 'demo#2',
                      stepId: 'tool-demo-2',
                      pipelineName: 'demo',
                    })
                  },
                },
                'Details',
              ),
            ],
          )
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
  it('locks the run pipeline and hides the selector', () => {
    const wrapper = mount(RunFlowPane, {
      props: { pipelineFile: 'pipelines/demo.ts', pipelineId: 'demo', pipelineName: 'chain' },
    })
    const graph = wrapper.get('[data-testid="graph-stub"]')
    expect(graph.attributes('data-pipeline')).toBe('demo')
    expect(graph.attributes('data-locked')).toBe('demo')
    expect(graph.attributes('data-selector-hidden')).toBe('true')
  })

  it('forwards a selected flow node as the run step id', async () => {
    const wrapper = mount(RunFlowPane, { props: { pipelineFile: 'pipelines/demo.ts' } })
    await wrapper.get('[data-testid="graph-stub"]').trigger('click')
    expect(wrapper.emitted('select-node')).toEqual([
      [{ nodeId: 'demo#2', name: 'tool', kind: 'tool' }],
    ])
  })

  it('forwards the details panel button as an open-details event', async () => {
    const wrapper = mount(RunFlowPane, { props: { pipelineFile: 'pipelines/demo.ts' } })
    await wrapper.get('[data-testid="graph-details-open-stub"]').trigger('click')
    expect(wrapper.emitted('open-details')).toEqual([
      [{ nodeId: 'demo#2', stepId: 'tool-demo-2', pipelineName: 'demo' }],
    ])
    expect(wrapper.emitted('select-node')).toBeUndefined()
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
    expect(wrapper.find('[data-testid="run-flow-summary"]').exists()).toBe(false)
  })

  it('forwards setRunOverlay and scrollToStep to the graph pane', () => {
    const wrapper = mount(RunFlowPane, { props: { pipelineFile: 'pipelines/demo.ts' } })
    const overlay = {
      runStates: STATES,
      focusStepId: 'demo#2',
      steps: [{ id: 'demo#2', index: 2 }],
    }

    wrapper.vm.setRunOverlay(overlay)
    wrapper.vm.scrollToStep('demo#2')

    const graph = wrapper.findComponent({ name: 'GraphPaneStub' }).vm as unknown as {
      setRunOverlay: ReturnType<typeof vi.fn>
      scrollToStep: ReturnType<typeof vi.fn>
    }
    expect(graph.setRunOverlay).toHaveBeenCalledWith(overlay)
    expect(graph.scrollToStep).toHaveBeenCalledWith('demo#2')
  })

  it('explains when the run does not name its pipeline file', () => {
    const wrapper = mount(RunFlowPane, { props: { pipelineFile: null } })

    expect(wrapper.find('[data-testid="graph-stub"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="run-flow-empty"]').text()).toContain('pipeline file')
  })
})
