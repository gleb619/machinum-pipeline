import { describe, expect, it } from 'vitest'
import { defineTool } from '../src/dsl.js'
import type { EffectiveDefaults } from '../src/pipeline-explanation/settings.js'
import { createExplainContext, explainPipeline } from '../src/pipeline-explanation/steps.js'
import type { Pipeline, PipelineStep } from '../src/types.js'

const defaults: EffectiveDefaults = {
  retry: { strategy: 'exp', max: 3, backoffMs: 1000 },
  onError: 'fail-run',
  concurrency: 4,
}

function tool(name: string): PipelineStep {
  const instance = defineTool<unknown, unknown>({
    name,
    version: '1.0.0',
    description: `${name} test tool`,
    async invoke(env) {
      return env
    },
  })
  return { type: 'tool', config: { tool: instance, name } }
}

function pipeline(id: string, steps: PipelineStep[]): Pipeline {
  return { id, steps, retry: { strategy: 'exp', max: 3, backoffMs: 1000 }, onError: 'fail-run' }
}

describe('explainPipeline nesting', () => {
  it('explains a shared stage once and reuses the same nested model', () => {
    const stage = pipeline('shared-stage', [tool('one'), tool('two')])
    const parent = pipeline('parent', [
      { type: 'subflow', config: { pipeline: stage } },
      { type: 'subflow', config: { pipeline: stage } },
    ])
    const context = createExplainContext()
    const warnings: string[] = []
    const explained = explainPipeline(parent, {}, defaults, warnings, context)

    expect(explained.steps[0]?.nested?.[0]).toBe(explained.steps[1]?.nested?.[0])
    expect(explained.steps[0]?.nested?.[0]?.stepCount).toBe(2)
    // A second top-level call with the same context reuses the whole explanation.
    expect(explainPipeline(parent, {}, defaults, warnings, context)).toBe(explained)
    expect(warnings).toEqual([])
  })

  it('truncates a self-referencing pipeline instead of recursing forever', () => {
    const cyclic = pipeline('cyclic', [tool('first')])
    cyclic.steps.push({ type: 'subflow', config: { pipeline: cyclic } })
    const warnings: string[] = []
    const explained = explainPipeline(cyclic, {}, defaults, warnings)

    expect(explained.steps[0]?.type).toBe('tool')
    expect(explained.steps[1]?.type).toBe('subflow')
    const recursive = explained.steps[1]?.nested?.[0]
    expect(recursive?.id).toBe('cyclic')
    expect(recursive?.steps).toEqual([])
    expect(warnings.join('\n')).toContain('references itself')
  })
})
