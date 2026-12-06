import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type InspectDocument, fetchInspect } from '../lib/chrome-api'
import { type LiveRun, subscribeLiveRuns } from '../lib/transport/live-runs'
import RunDetailView from './RunDetailView.vue'

vi.mock('../lib/chrome-api', () => ({ fetchInspect: vi.fn() }))
vi.mock('../lib/transport/live-runs', () => ({ subscribeLiveRuns: vi.fn() }))

const fetchInspectMock = vi.mocked(fetchInspect)
const subscribeLiveRunsMock = vi.mocked(subscribeLiveRuns)
const liveSinks: Array<(runs: LiveRun[]) => void> = []

/** Exposed graph-side handle the run detail drives imperatively (S8, T471). */
const flowSpies = vi.hoisted(() => ({ setRunOverlay: vi.fn(), scrollToStep: vi.fn() }))

vi.mock('./RunFlowPane.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'RunFlowPaneStub',
      props: { pipelineFile: { type: String, default: null } },
      emits: ['select-node', 'open-details'],
      setup(_props, { emit, expose }) {
        expose(flowSpies)
        return () =>
          h('div', {
            'data-testid': 'run-flow-stub',
            onClick: () => emit('select-node', { nodeId: 'demo-pipe#2', name: 'x', kind: 'tool' }),
          })
      },
    }),
  }
})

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
  trace: [
    { stepId: 'demo-pipe#1', name: 'source', index: 1, type: 'source', state: 'done' },
    { stepId: 'demo-pipe#2', name: 'tool', index: 2, type: 'tool', state: 'done' },
  ],
  logTail: [],
  logFiles: [],
  deadLetters: [],
  files: [],
}

beforeEach(() => {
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
})

describe('RunDetailView flow overlay (imperative, S8)', () => {
  it('pushes the run overlay into the flow pane after a live reload', async () => {
    const wrapper = mount(RunDetailView, { props: { runId: 'abcdef12-3456' } })
    await flushPromises()

    liveSinks[0]?.([{ id: 'abcdef12-3456', state: 'done', rev: 'r2' }])
    await flushPromises()

    const overlay = flowSpies.setRunOverlay.mock.calls.at(-1)?.[0] as {
      runStates: Record<string, string>
      steps: Array<{ id: string; index: number }>
    }
    expect(overlay.runStates).toEqual({ 'demo-pipe#1': 'done', 'demo-pipe#2': 'done' })
    expect(overlay.steps).toEqual([
      { id: 'demo-pipe#1', index: 1 },
      { id: 'demo-pipe#2', index: 2 },
    ])
    wrapper.unmount()
  })

  it('pushes a focus change and scrolls the matching node', async () => {
    const wrapper = mount(RunDetailView, { props: { runId: 'abcdef12-3456' } })
    await flushPromises()

    await wrapper.get('[data-testid="run-flow-stub"]').trigger('click')

    expect(flowSpies.setRunOverlay.mock.calls.at(-1)?.[0]).toMatchObject({
      focusStepId: 'demo-pipe#2',
    })
    expect(flowSpies.scrollToStep).toHaveBeenCalledWith('demo-pipe#2')
    wrapper.unmount()
  })
})
