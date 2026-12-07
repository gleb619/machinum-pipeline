import { describe, expect, it } from 'vitest'
import type { ExplainedPipeline, ExplainedStep, PipelineExplanation } from './explain-api'
import { findToolSteps, flattenExplanation, pipelineRows } from './explain-rows'

const retry = { max: 0, backoffMs: 0, strategy: 'none' }

function step(overrides: Partial<ExplainedStep> = {}): ExplainedStep {
  return {
    index: 1,
    type: 'tool',
    stepIdName: 'tool',
    stepIdPattern: 'tool',
    description: '',
    cardinality: '1:1',
    ...overrides,
  }
}

function pipe(id: string, steps: ExplainedStep[]): ExplainedPipeline {
  return { id, retry, onError: 'fail', stepCount: steps.length, steps }
}

function explanation(pipelines: ExplainedPipeline[]): PipelineExplanation {
  return {
    schemaVersion: 1,
    command: 'mt explain',
    file: 'pipelines/demo.ts',
    project: { name: 'demo', root: '/tmp/demo' },
    runnable: {
      kind: 'pipeline',
      id: pipelines[0]?.id ?? 'main',
      pipelineCount: pipelines.length,
      pipelines,
    },
    defaults: { retry, onError: 'fail', concurrency: 1 },
    defaultsNote: '',
    warnings: [],
  }
}

/** `main` step 1 subflows into `stage-a`; step 2 is a plain tool. */
function nestedModel(): PipelineExplanation {
  const child = pipe('stage-a', [step({ index: 1, name: 'normalize' })])
  return explanation([
    pipe('main', [
      step({ index: 1, type: 'subflow', name: 'stage', nested: [child] }),
      step({ index: 2, name: 'summary' }),
    ]),
  ])
}

describe('flattenExplanation', () => {
  it('inlines nested pipelines under the owning step with depth and path', () => {
    const rows = flattenExplanation(nestedModel())

    expect(rows.map((row) => [row.kind, row.depth, row.path])).toEqual([
      ['pipeline', 0, 'main'],
      ['step', 0, 'main'],
      ['pipeline', 1, 'main/1/stage-a'],
      ['step', 1, 'main/1/stage-a'],
      ['step', 0, 'main'],
    ])
  })

  it('keys the same pipeline instance distinctly under each parent', () => {
    const shared = pipe('shared', [step({ index: 1, name: 'normalize' })])
    const rows = flattenExplanation(
      explanation([
        pipe('root', [
          step({ index: 1, type: 'subflow', nested: [shared] }),
          step({ index: 2, type: 'subflow', nested: [shared] }),
        ]),
      ]),
    )

    const sharedSteps = rows.filter((row) => row.step && row.path.endsWith('/shared'))
    expect(sharedSteps.map((row) => row.path)).toEqual(['root/1/shared', 'root/2/shared'])
    expect(new Set(sharedSteps.map((row) => row.key)).size).toBe(2)
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
  })
})

describe('findToolSteps', () => {
  it('matches only tool steps whose name is the selected tool, at any depth', () => {
    const model = nestedModel()
    model.runnable.pipelines[0]?.steps.push(
      step({ index: 3, type: 'source', name: 'normalize' }),
      step({ index: 4, name: 'normalize' }),
    )

    const matches = findToolSteps(model, 'normalize')

    expect(matches.map((row) => row.path)).toEqual(['main/1/stage-a', 'main'])
    expect(matches.every((row) => row.step?.type === 'tool')).toBe(true)
  })

  it('returns no rows when the tool is absent', () => {
    expect(findToolSteps(nestedModel(), 'different-tool')).toEqual([])
  })
})

describe('pipelineRows', () => {
  it('keeps one pipeline subtree and drops sibling pipelines', () => {
    const model = explanation([
      pipe('alpha', [step({ index: 1, name: 'normalize' })]),
      pipe('beta', [step({ index: 1, type: 'subflow', nested: [pipe('beta-child', [])] })]),
    ])
    const rows = flattenExplanation(model)

    expect(pipelineRows(rows, 'alpha').map((row) => row.path)).toEqual(['alpha', 'alpha'])
    expect(pipelineRows(rows, 'beta').map((row) => row.path)).toEqual([
      'beta',
      'beta',
      'beta/1/beta-child',
    ])
  })
})
