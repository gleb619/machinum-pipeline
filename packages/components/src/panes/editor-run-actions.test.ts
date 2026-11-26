import { describe, expect, it } from 'vitest'
import {
  type EditorGraphNode,
  cursorStepAt,
  replayAction,
  runAction,
  stepAtLine,
  stepIndexOf,
  toCursorStep,
} from './editor-run-actions'

const nodes: readonly EditorGraphNode[] = [
  { id: 'pipelines/a.ts#1', kind: 'source', name: 'file://', loc: { line: 3 } },
  { id: 'pipelines/a.ts#2', kind: 'tool', name: 'wordCounter', loc: { line: 5 } },
  { id: 'pipelines/a.ts#3', kind: 'flatMap', name: 'flatMap', loc: { line: 9 } },
]

describe('stepIndexOf', () => {
  it('reads the 1-based suffix of plain, branch and container ids', () => {
    expect(stepIndexOf('pipelines/a.ts#3')).toBe(3)
    expect(stepIndexOf('fork#2::pipelines/b.ts#12')).toBe(12)
    expect(stepIndexOf('group:pipelines/a.ts#4')).toBe(4)
  })

  it('rejects ids without a positive integer suffix', () => {
    expect(stepIndexOf('pipelines/a.ts')).toBeUndefined()
    expect(stepIndexOf('pipelines/a.ts#0')).toBeUndefined()
    expect(stepIndexOf('pipelines/a.ts#x')).toBeUndefined()
    expect(stepIndexOf('#')).toBeUndefined()
  })
})

describe('stepAtLine', () => {
  it('returns the deepest step at or above the caret line', () => {
    expect(stepAtLine(nodes, 1)).toBeUndefined()
    expect(stepAtLine(nodes, 3)?.id).toBe('pipelines/a.ts#1')
    expect(stepAtLine(nodes, 5)?.id).toBe('pipelines/a.ts#2')
    expect(stepAtLine(nodes, 7)?.id).toBe('pipelines/a.ts#2')
    expect(stepAtLine(nodes, 40)?.id).toBe('pipelines/a.ts#3')
  })

  it('skips lane labels, group boxes and nodes without a loc', () => {
    const extra: EditorGraphNode[] = [
      ...nodes,
      { id: 'lane:all', kind: 'lane', name: 'All pipelines', loc: { line: 8 } },
      { id: 'group:pipelines/a.ts#2', kind: 'group', name: 'batch', loc: { line: 8 } },
      { id: 'pipelines/a.ts#9', kind: 'tool', name: 'noLoc' },
    ]
    expect(stepAtLine(extra, 8)?.id).toBe('pipelines/a.ts#2')
    expect(stepAtLine(extra, 100)?.id).toBe('pipelines/a.ts#3')
  })

  it('keeps the first node when two steps share a line', () => {
    const tied: EditorGraphNode[] = [
      { id: 'pipelines/a.ts#4', kind: 'fork', name: 'fork', loc: { line: 12 } },
      { id: 'pipelines/a.ts#5', kind: 'tool', name: 'x', loc: { line: 12 } },
    ]
    expect(stepAtLine(tied, 12)?.id).toBe('pipelines/a.ts#4')
  })

  it('ignores a non-finite line', () => {
    expect(stepAtLine(nodes, Number.NaN)).toBeUndefined()
  })
})

describe('toCursorStep / cursorStepAt', () => {
  it('adds the tool name only for tool steps', () => {
    expect(toCursorStep(nodes[1] as EditorGraphNode)).toEqual({
      stepIndex: 2,
      line: 5,
      name: 'wordCounter',
      kind: 'tool',
      toolName: 'wordCounter',
    })
    expect(toCursorStep(nodes[2] as EditorGraphNode)).toEqual({
      stepIndex: 3,
      line: 9,
      name: 'flatMap',
      kind: 'flatMap',
    })
  })

  it('returns null when the node cannot be addressed by index', () => {
    expect(toCursorStep({ id: 'no-index', kind: 'tool', name: 'x', loc: { line: 2 } })).toBeNull()
    expect(toCursorStep({ id: 'pipelines/a.ts#1', kind: 'tool', name: 'x' })).toBeNull()
  })

  it('maps a caret line to a cursor step', () => {
    expect(cursorStepAt(nodes, 1)).toBeNull()
    expect(cursorStepAt(nodes, 6)?.stepIndex).toBe(2)
  })
})

describe('runAction / replayAction', () => {
  const step = {
    stepIndex: 2,
    line: 5,
    name: 'wordCounter',
    kind: 'tool',
    toolName: 'wordCounter',
  } as const

  it('builds the run payload with the selected export and tool name', () => {
    expect(runAction({ declared: 'pipelines/a.ts', step, pipelineName: 'chain' })).toEqual({
      declared: 'pipelines/a.ts',
      stepIndex: 2,
      pipelineName: 'chain',
      toolName: 'wordCounter',
    })
  })

  it('omits optional fields for a plain pipeline step', () => {
    expect(
      runAction({
        declared: 'pipelines/a.ts',
        step: { ...step, kind: 'flatMap', toolName: undefined },
      }),
    ).toEqual({ declared: 'pipelines/a.ts', stepIndex: 2 })
  })

  it('replay returns the same addressing fields; the caller adds stopAfter', () => {
    expect(replayAction({ declared: 'pipelines/a.ts', step, pipelineName: 'chain' })).toEqual(
      runAction({ declared: 'pipelines/a.ts', step, pipelineName: 'chain' }),
    )
  })
})
