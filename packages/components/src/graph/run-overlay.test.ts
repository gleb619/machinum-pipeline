import { describe, expect, it } from 'vitest'
import { buildRunOverlay, nodeStepIndex, stepIdForNode, stepIdIndex } from './run-overlay'

const STEPS = [
  { id: 'source-source-1', index: 1 },
  { id: 'target-target-2', index: 2 },
]

describe('run overlay id parsing', () => {
  it('reads the trailing engine seq and the graph index suffix', () => {
    expect(stepIdIndex('source-source-1')).toBe(1)
    expect(stepIdIndex('tool-word-counter-12')).toBe(12)
    expect(stepIdIndex('source-source-1/batch-0')).toBeUndefined()
    expect(stepIdIndex('standalone')).toBeUndefined()
    expect(nodeStepIndex('practical-extract-en#2')).toBe(2)
    expect(nodeStepIndex('fork#3::branch#1')).toBe(1)
    expect(nodeStepIndex('lane:0:practical-extract-en')).toBeUndefined()
    expect(nodeStepIndex('group:practical-extract-en#4')).toBe(4)
  })
})

describe('stepIdForNode graph-id → engine-id resolution', () => {
  it('matches a step id directly or through its nested owner prefix', () => {
    expect(stepIdForNode('source-source-1', STEPS)).toBe('source-source-1')
    expect(stepIdForNode('pipe::source-source-1', STEPS)).toBe('source-source-1')
  })

  it('resolves a unique index and keeps the caller fallback when indices collide', () => {
    expect(stepIdForNode('practical-extract-en#2', STEPS)).toBe('target-target-2')
    expect(stepIdForNode('practical-extract-en#9', STEPS)).toBeUndefined()
    expect(
      stepIdForNode('practical-extract-en#2', [
        { id: 'tool-a-1', index: 2 },
        { id: 'tool-b-2', index: 2 },
      ]),
    ).toBeUndefined()
  })

  it('returns nothing without a trace', () => {
    expect(stepIdForNode('practical-extract-en#2', undefined)).toBeUndefined()
    expect(stepIdForNode('practical-extract-en#2', [])).toBeUndefined()
  })
})

describe('buildRunOverlay engine-id → graph-id bridge', () => {
  it('paints a graph node from its engine step state through the index map', () => {
    const overlay = buildRunOverlay({
      runStates: { 'source-source-1': 'done', 'target-target-2': 'paused' },
      steps: STEPS,
    })
    expect(overlay.stateFor('practical-extract-en#1')).toBe('done')
    expect(overlay.stateFor('practical-extract-en#2')).toBe('paused')
    expect(overlay.stateFor('practical-extract-en#3')).toBeUndefined()
  })

  it('falls back to the engine id trailing seq when no step list is supplied', () => {
    const overlay = buildRunOverlay({
      runStates: { 'source-source-1': 'done', 'target-target-2': 'failed' },
    })
    expect(overlay.stateFor('practical-extract-en#1')).toBe('done')
    expect(overlay.stateFor('practical-extract-en#2')).toBe('failed')
  })

  it('keeps a direct graph-id state (older callers) as the strongest match', () => {
    const overlay = buildRunOverlay({
      runStates: { 'demo#1': 'running' },
      focusStepId: 'demo#1',
    })
    expect(overlay.stateFor('demo#1')).toBe('running')
    expect(overlay.focused('demo#1')).toBe(true)
  })

  it('focuses the node whose index matches the focused engine step', () => {
    const overlay = buildRunOverlay({ focusStepId: 'target-target-2', steps: STEPS })
    expect(overlay.focused('practical-extract-en#2')).toBe(true)
    expect(overlay.focused('practical-extract-en#1')).toBe(false)
    expect(overlay.focused('lane:0:practical-extract-en')).toBe(false)
  })

  it('never guesses when two step ids share one index (fork branches, nested pipes)', () => {
    const overlay = buildRunOverlay({
      runStates: { 'source-source-1': 'done', 'tool-echo-1': 'failed' },
      steps: [
        { id: 'source-source-1', index: 1 },
        { id: 'tool-echo-1', index: 1 },
      ],
    })
    expect(overlay.stateFor('practical-extract-en#1')).toBeUndefined()
  })

  it('matches nested `<owner>::<stepId>` node ids directly', () => {
    const overlay = buildRunOverlay({ runStates: { 'tool-echo-2': 'done' } })
    expect(overlay.stateFor('fork#1::tool-echo-2')).toBe('done')
    expect(overlay.stateFor('fork#1::other-tool-5')).toBeUndefined()
  })

  it('resolves the step to its rendered graph node for scroll-to-node', () => {
    const overlay = buildRunOverlay({ steps: STEPS })
    const nodeIds = [
      'lane:0:practical-extract-en',
      'group:source-source-1',
      'practical-extract-en#1',
      'practical-extract-en#2',
    ]
    expect(overlay.nodeIdForStep('source-source-1', nodeIds)).toBe('practical-extract-en#1')
    expect(overlay.nodeIdForStep('target-target-2', nodeIds)).toBe('practical-extract-en#2')
    expect(overlay.nodeIdForStep('unknown-step-9', nodeIds)).toBeUndefined()
  })

  it('resolves nested engine ids through their `::` node suffix', () => {
    const overlay = buildRunOverlay({ steps: [{ id: 'inner-step-1', index: 1 }] })
    expect(overlay.nodeIdForStep('inner-step-1', ['fork#1::inner-step-1', 'other#1'])).toBe(
      'fork#1::inner-step-1',
    )
  })

  it('exposes the engine id → index lookup', () => {
    const overlay = buildRunOverlay({ steps: STEPS })
    expect(overlay.indexOf('target-target-2')).toBe(2)
    expect(overlay.indexOf('tool-echo-7')).toBe(7)
  })
})
