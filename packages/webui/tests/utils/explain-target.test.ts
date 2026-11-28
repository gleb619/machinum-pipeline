import type { ExplainedPipeline, ExplainedStep, PipelineExplanation } from '@mt/core'
import { describe, expect, it } from 'vitest'
import {
  ExplainTargetError,
  applyExplainTarget,
  parseExplainTarget,
} from '../../server/utils/explain-target.js'

const RETRY = { max: 3, backoffMs: 1000, strategy: 'exp' as const }

function stepOf(index: number): ExplainedStep {
  return {
    index,
    type: 'tool',
    stepIdName: `step-${index}`,
    stepIdPattern: `<seq>:step-${index}`,
    description: `step ${index}`,
    cardinality: '1:1',
  }
}

function pipelineOf(id: string, stepCount: number): ExplainedPipeline {
  return {
    id,
    retry: RETRY,
    onError: 'fail-run',
    stepCount,
    steps: Array.from({ length: stepCount }, (_, i) => stepOf(i + 1)),
  }
}

function explanationOf(
  pipelines: ExplainedPipeline[],
  kind: 'pipeline' | 'process' = pipelines.length > 1 ? 'process' : 'pipeline',
): PipelineExplanation {
  return {
    schemaVersion: 1,
    command: 'mt explain',
    file: 'pipelines/demo.ts',
    project: { name: 'demo', root: '/tmp/demo' },
    defaults: { retry: RETRY, onError: 'fail-run', concurrency: 4 },
    defaultsNote: '',
    runnable: { kind, id: 'run', pipelineCount: pipelines.length, pipelines },
    runtime: {
      note: '',
      runDir: '',
      cacheDir: '',
      files: {},
      eventOrder: [],
      states: [],
      stateMachineNote: '',
      eventTypes: [],
      hooks: {},
    },
    warnings: [],
  }
}

function stepIndexes(explanation: PipelineExplanation): number[] {
  return explanation.runnable.pipelines[0]?.steps.map((step) => step.index) ?? []
}

describe('applyExplainTarget', () => {
  it('trims a single pipeline to the requested step', () => {
    const result = applyExplainTarget(explanationOf([pipelineOf('basic', 4)]), { stepIndex: 2 })

    expect(result.runnable.pipelines).toHaveLength(1)
    expect(stepIndexes(result)).toEqual([1, 2])
    expect(result.runnable.pipelines[0]?.stepCount).toBe(2)
    expect(result.target).toEqual({ pipelineId: 'basic', stepIndex: 2 })
  })

  it('keeps step 1 only', () => {
    const result = applyExplainTarget(explanationOf([pipelineOf('basic', 4)]), { stepIndex: 1 })

    expect(stepIndexes(result)).toEqual([1])
    expect(result.target).toEqual({ pipelineId: 'basic', stepIndex: 1 })
  })

  it('selects a process child by id and clamps the step to it', () => {
    const process = explanationOf([pipelineOf('pass', 2), pipelineOf('work', 4)])
    const result = applyExplainTarget(process, { pipelineId: 'pass', stepIndex: 4 })

    expect(result.runnable.pipelines).toHaveLength(1)
    expect(result.runnable.pipelines[0]?.id).toBe('pass')
    expect(stepIndexes(result)).toEqual([1, 2])
    expect(result.target).toEqual({ pipelineId: 'pass', stepIndex: 2 })
  })

  it('auto-selects the first process child with enough steps', () => {
    const process = explanationOf([pipelineOf('pass', 2), pipelineOf('work', 4)])
    const result = applyExplainTarget(process, { stepIndex: 3 })

    expect(result.runnable.pipelines[0]?.id).toBe('work')
    expect(stepIndexes(result)).toEqual([1, 2, 3])
    expect(result.target).toEqual({ pipelineId: 'work', stepIndex: 3 })
  })

  it('auto-selects an earlier child when it already covers the step', () => {
    const process = explanationOf([pipelineOf('pass', 2), pipelineOf('work', 4)])
    const result = applyExplainTarget(process, { stepIndex: 1 })

    expect(result.runnable.pipelines[0]?.id).toBe('pass')
    expect(result.target).toEqual({ pipelineId: 'pass', stepIndex: 1 })
  })

  it('clamps a step beyond every pipeline to the last non-empty one', () => {
    const process = explanationOf([pipelineOf('pass', 2), pipelineOf('work', 4)])
    const result = applyExplainTarget(process, { stepIndex: 10 })

    expect(result.runnable.pipelines[0]?.id).toBe('work')
    expect(stepIndexes(result)).toEqual([1, 2, 3, 4])
    expect(result.target).toEqual({ pipelineId: 'work', stepIndex: 4 })
  })

  it('preserves nested step pipelines untouched', () => {
    const outer = pipelineOf('outer', 2)
    const nested = pipelineOf('nested', 3)
    const first = outer.steps[0]
    if (!first) throw new Error('fixture has no steps')
    first.nested = [nested]

    const result = applyExplainTarget(explanationOf([outer]), { stepIndex: 2 })

    const trimmedFirst = result.runnable.pipelines[0]?.steps[0]
    expect(trimmedFirst?.nested).toEqual([nested])
  })

  it('rejects an unknown pipeline id with 404', () => {
    const thrower = () =>
      applyExplainTarget(explanationOf([pipelineOf('basic', 4)]), {
        pipelineId: 'nope',
        stepIndex: 1,
      })

    expect(thrower).toThrow(ExplainTargetError)
    try {
      thrower()
    } catch (error) {
      const targetError = error as ExplainTargetError
      expect(targetError.statusCode).toBe(404)
      expect(targetError.message).toBe('Unknown pipeline: nope')
    }
  })

  it('rejects invalid step indexes with 400', () => {
    for (const stepIndex of [0, -1, 1.5, Number.NaN]) {
      try {
        applyExplainTarget(explanationOf([pipelineOf('basic', 4)]), { stepIndex })
        throw new Error('expected ExplainTargetError')
      } catch (error) {
        expect(error).toBeInstanceOf(ExplainTargetError)
        expect((error as ExplainTargetError).statusCode).toBe(400)
      }
    }
  })
})

describe('parseExplainTarget', () => {
  it('returns undefined when step is absent, ignoring a pipeline', () => {
    expect(parseExplainTarget(undefined, 'basic')).toBeUndefined()
  })

  it('parses step with and without a pipeline', () => {
    expect(parseExplainTarget('2', 'basic')).toEqual({ pipelineId: 'basic', stepIndex: 2 })
    expect(parseExplainTarget(' 3 ', undefined)).toEqual({ stepIndex: 3 })
    expect(parseExplainTarget('1', '')).toEqual({ stepIndex: 1 })
  })

  it('rejects non-positive, non-integer and repeated step values', () => {
    for (const bad of ['0', '-1', '1.5', 'abc', '', '2x']) {
      expect(() => parseExplainTarget(bad, undefined)).toThrow('step must be a positive integer')
    }
    expect(() => parseExplainTarget(['1', '2'], undefined)).toThrow(
      'step must be a positive integer',
    )
  })

  it('rejects a repeated pipeline value', () => {
    expect(() => parseExplainTarget('1', ['a', 'b'])).toThrow('pipeline must be a single id')
  })
})
