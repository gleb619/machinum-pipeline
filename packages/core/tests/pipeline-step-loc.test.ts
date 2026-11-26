import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EffectiveDefaults } from '../src/pipeline-explanation/settings.js'
import { explainPipeline } from '../src/pipeline-explanation/steps.js'
import { buildPipelineGraph } from '../src/pipeline-graph.js'
import type { Settings } from '../src/types.js'
import { locPipeline, locProcess, type locProcessChild } from './fixtures/loc-pipeline.js'

const fixturePath = fileURLToPath(new URL('./fixtures/loc-pipeline.ts', import.meta.url))
const fixtureLines = readFileSync(fixturePath, 'utf8').split('\n')

/** 1-based line of the n-th occurrence of `needle` in the fixture. */
function lineOf(needle: string, occurrence = 1): number {
  let seen = 0
  for (let i = 0; i < fixtureLines.length; i++) {
    if (fixtureLines[i]?.includes(needle)) {
      seen++
      if (seen === occurrence) return i + 1
    }
  }
  throw new Error(`fixture line not found: ${needle} (#${occurrence})`)
}

const defaults: EffectiveDefaults = {
  retry: { strategy: 'exp', max: 3, backoffMs: 100 },
  onError: 'fail-run',
  concurrency: 1,
}
const settings: Settings = {}

function explain(pipeline: typeof locPipeline) {
  return buildPipelineGraph(explainPipeline(pipeline, settings, defaults, []))
}

describe('pipeline step source locations', () => {
  it('tags every declared step with the DSL call line in the fixture', () => {
    const graph = explain(locPipeline)
    const [source, tap, tool, subflow, target] = graph.nodes

    expect(graph.nodes.map((node) => node.step)).toEqual([
      'source',
      'tap',
      'tool',
      'subflow',
      'target',
    ])
    for (const node of graph.nodes) {
      expect(node.loc?.file?.endsWith('packages/core/tests/fixtures/loc-pipeline.ts')).toBe(true)
      expect(node.loc?.line).toBeTypeOf('number')
      expect(node.loc?.column).toBeTypeOf('number')
    }
    expect(source?.loc?.line).toBe(lineOf(".from('@loc-in')"))
    expect(tap?.loc?.line).toBe(lineOf('.tap(() => {})', 1))
    expect(tool?.loc?.line).toBe(lineOf('.use(echo)', 1))
    expect(subflow?.loc?.line).toBe(lineOf('.subflow(', 1))
    expect(target?.loc?.line).toBe(lineOf(".to('@loc-out')"))
  })

  it('keeps the child steps’ own locations inside a subflow container', () => {
    const graph = explain(locPipeline)
    const container = graph.nodes.find((node) => node.step === 'subflow')?.container

    expect(container?.nodes.map((node) => node.step)).toEqual(['tap', 'tool'])
    expect(container?.nodes[0]?.loc?.line).toBe(lineOf('.tap(() => {})', 2))
    expect(container?.nodes[1]?.loc?.line).toBe(lineOf('.use(echo)', 2))
    // Child nodes must not inherit the parent's `.subflow(...)` line.
    expect(container?.nodes[1]?.loc?.line).not.toBe(lineOf('.subflow(', 1))
  })

  it('keeps per-pipeline locations for process children', () => {
    expect(locProcess.pipelines).toHaveLength(2)
    const parent = explain(locProcess.pipelines[0] as typeof locPipeline)
    const child = explain(locProcess.pipelines[1] as typeof locProcessChild)

    expect(parent.nodes[0]?.loc?.line).toBe(lineOf(".from('@loc-in')"))
    expect(child.nodes[0]?.loc?.line).toBe(lineOf(".from('@loc-process-in')"))
    expect(child.nodes[1]?.loc?.line).toBe(lineOf('.use(echo)', 3))
    expect(child.nodes[2]?.loc?.line).toBe(lineOf(".to('@loc-process-out')"))
    expect(child.nodes[0]?.loc?.line).not.toBe(parent.nodes[0]?.loc?.line)
  })
})
