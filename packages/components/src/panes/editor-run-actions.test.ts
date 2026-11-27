import { describe, expect, it } from 'vitest'
import {
  EDITOR_LENS_LABELS,
  EDITOR_LENS_TITLES,
  type EditorGraphNode,
  applyLensEdit,
  buildEditorLenses,
  cursorStepAt,
  findRunnableDefinitions,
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
      kind: 'tool',
    })
  })

  it('omits optional fields for a plain pipeline step', () => {
    expect(
      runAction({
        declared: 'pipelines/a.ts',
        step: { ...step, kind: 'flatMap', toolName: undefined },
      }),
    ).toEqual({ declared: 'pipelines/a.ts', stepIndex: 2, kind: 'flatMap' })
  })

  it('replay returns the same addressing fields; the caller adds stopAfter', () => {
    expect(replayAction({ declared: 'pipelines/a.ts', step, pipelineName: 'chain' })).toEqual(
      runAction({ declared: 'pipelines/a.ts', step, pipelineName: 'chain' }),
    )
  })
})

describe('buildEditorLenses', () => {
  const lensNodes: readonly EditorGraphNode[] = [
    { id: 'pipelines/a.ts#1', kind: 'source', name: 'file://', loc: { line: 3 } },
    {
      id: 'pipelines/a.ts#2',
      kind: 'tool',
      name: 'wordCounter',
      loc: { line: 5 },
      args: [{ name: 'text', target: 'item', required: true }],
    },
    { id: 'pipelines/a.ts#3', kind: 'flatMap', name: 'flatMap', loc: { line: 7 } },
    { id: 'pipelines/a.ts#4', kind: 'fork', name: 'fork', loc: { line: 9 } },
    { id: 'pipelines/a.ts#5', kind: 'target', name: 'file://out', loc: { line: 11 } },
  ]

  it('adds one lens row per step line, sorted, with VS-Code-like labels', () => {
    const lenses = buildEditorLenses(lensNodes)
    expect(lenses.map((lens) => lens.line)).toEqual([3, 5, 7, 9, 11])
    expect(lenses[0]?.actions.map((action) => action.label)).toEqual([
      EDITOR_LENS_LABELS.runPipe,
      EDITOR_LENS_LABELS.replay,
      EDITOR_LENS_LABELS.explain,
    ])
    expect(lenses[4]?.actions.map((action) => action.label)).toEqual([
      EDITOR_LENS_LABELS.run,
      EDITOR_LENS_LABELS.replay,
      EDITOR_LENS_LABELS.explain,
    ])
  })

  it('offers Run step only on runnable step kinds and keeps the step payload', () => {
    const lenses = buildEditorLenses(lensNodes)
    const tool = lenses[1]?.actions.find((action) => action.kind === 'run-step')
    expect(tool).toMatchObject({
      label: '▶ Run step',
      step: { stepIndex: 2, kind: 'tool', toolName: 'wordCounter' },
    })
    expect(tool?.step?.args).toEqual([{ name: 'text', target: 'item', required: true }])
    expect(
      lenses[0]?.actions.some((action) => action.kind === 'run-step'),
      'source has no Run step',
    ).toBe(false)
    expect(
      lenses[4]?.actions.some((action) => action.kind === 'run-step'),
      'target has no Run step',
    ).toBe(false)
    expect(
      lenses.slice(1, 4).every((lens) => lens.actions.some((a) => a.kind === 'run-step')),
    ).toBe(true)
  })

  it('replays on every step line and skips lanes, groups and nodes without a loc', () => {
    const extra: EditorGraphNode[] = [
      ...lensNodes,
      { id: 'lane:all', kind: 'lane', name: 'All pipelines', loc: { line: 4 } },
      { id: 'group:pipelines/a.ts#2', kind: 'group', name: 'batch', loc: { line: 6 } },
      { id: 'pipelines/a.ts#9', kind: 'tool', name: 'noLoc' },
    ]
    const lenses = buildEditorLenses(extra)
    expect(lenses.map((lens) => lens.line)).toEqual([3, 5, 7, 9, 11])
    expect(lenses.every((lens) => lens.actions.some((action) => action.kind === 'replay'))).toBe(
      true,
    )
  })

  it('collapses two steps that share a line into one lens row', () => {
    const tied: readonly EditorGraphNode[] = [
      { id: 'pipelines/a.ts#1', kind: 'source', name: 'file://', loc: { line: 2 } },
      { id: 'pipelines/a.ts#2', kind: 'tool', name: 'x', loc: { line: 2 } },
    ]
    const lenses = buildEditorLenses(tied)
    expect(lenses).toHaveLength(1)
    expect(lenses[0]?.actions.map((action) => action.kind)).toEqual([
      'run-pipe',
      'run-step',
      'replay',
      'explain',
    ])
  })

  it('places Explain to here directly after Replay to here', () => {
    const lenses = buildEditorLenses(lensNodes)
    expect(lenses[1]?.actions.map((action) => action.kind)).toEqual([
      'run-step',
      'replay',
      'explain',
    ])
    const explain = lenses[1]?.actions.find((action) => action.kind === 'explain')
    expect(explain).toMatchObject({
      label: EDITOR_LENS_LABELS.explain,
      title: EDITOR_LENS_TITLES.explain,
      step: { stepIndex: 2, kind: 'tool', toolName: 'wordCounter' },
    })
  })

  it('adds whole-runnable lenses on the definePipeline and defineProcess call lines', () => {
    const source = [
      "import { definePipeline, defineProcess } from '@mt/core'",
      'const chain = definePipeline()',
      "  .from('file://in')",
      'export default defineProcess([chain])',
    ].join('\n')
    const lenses = buildEditorLenses([], source)

    expect(lenses.map((lens) => lens.line)).toEqual([2, 4])
    expect(lenses[0]?.actions).toEqual([
      {
        kind: 'run-pipe',
        label: EDITOR_LENS_LABELS.runPipe,
        title: EDITOR_LENS_TITLES.runPipe,
        runnableKind: 'pipeline',
      },
    ])
    expect(lenses[1]?.actions).toEqual([
      {
        kind: 'run-pipe',
        label: EDITOR_LENS_LABELS.runProcess,
        title: EDITOR_LENS_TITLES.runProcess,
        runnableKind: 'process',
      },
    ])
  })

  it('does not duplicate a run lens when a graph node shares the definition line', () => {
    const lenses = buildEditorLenses(
      [{ id: 'pipelines/a.ts#1', kind: 'source', name: 'file://', loc: { line: 1 } }],
      "definePipeline().from('file://in')",
    )

    expect(lenses).toHaveLength(1)
    expect(lenses[0]?.actions.filter((action) => action.kind === 'run-pipe')).toHaveLength(1)
    expect(lenses[0]?.actions.map((action) => action.kind)).toEqual([
      'run-pipe',
      'replay',
      'explain',
    ])
  })

  it('keeps definition lenses in sync with the current source text', () => {
    expect(buildEditorLenses([], 'const x = 1')).toEqual([])
    expect(buildEditorLenses([], 'definePipeline()')).toHaveLength(1)
    // Changed text that no longer declares a runnable drops the stale definition row.
    expect(buildEditorLenses([], '// definePipeline()')).toEqual([])
  })
})

describe('findRunnableDefinitions', () => {
  it('finds both call kinds with 1-based lines and skips comment lines', () => {
    const source = [
      '// definePipeline()',
      ' * defineProcess()',
      '/* definePipeline() */',
      'definePipeline<Input, Output>({ id: "a" })',
      'defineProcess([pipeline]) // definePipeline()',
    ].join('\n')

    expect(findRunnableDefinitions(source)).toEqual([
      { kind: 'pipeline', line: 4 },
      { kind: 'process', line: 5 },
    ])
  })
})

describe('applyLensEdit', () => {
  const lenses = [
    { line: 3, actions: [] },
    { line: 8, actions: [] },
  ]

  it('shifts lens lines after an insertion and keeps rows above it', () => {
    const withTop = [{ line: 1, actions: [] }, ...lenses]
    const next = applyLensEdit(withTop, { startLine: 2, endLine: 2, insertedLines: 2 })
    expect(next.map((lens) => lens.line)).toEqual([1, 5, 10])
  })

  it('drops rows inside a replaced range and pulls later rows up on deletion', () => {
    const next = applyLensEdit(lenses, { startLine: 3, endLine: 7, insertedLines: 1 })
    expect(next.map((lens) => lens.line)).toEqual([3, 5])
  })
})
