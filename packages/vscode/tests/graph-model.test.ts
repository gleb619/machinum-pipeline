import { describe, expect, it } from 'vitest'
import {
  type ExplainedPipelineView,
  type ExplainedStepView,
  type PipelineExplanationView,
  buildPipelineGraph,
  toGraphResponse,
} from '../src/explain-model'

function step(overrides: Partial<ExplainedStepView> & Pick<ExplainedStepView, 'index' | 'type'>) {
  return {
    description: '',
    cardinality: '1 → 1',
    ...overrides,
  } satisfies ExplainedStepView
}

function pipeline(id: string, steps: ExplainedStepView[]): ExplainedPipelineView {
  return { id, steps }
}

function explanation(pipelines: ExplainedPipelineView[]): PipelineExplanationView {
  return {
    schemaVersion: 1,
    file: 'pipelines/basic.ts',
    runnable: { kind: 'pipeline', id: pipelines[0]?.id ?? 'basic', pipelines },
  }
}

describe('buildPipelineGraph', () => {
  it('maps steps to nodes and chains edges in declaration order', () => {
    const graph = buildPipelineGraph(
      pipeline('basic', [
        step({ index: 1, type: 'source', uri: 'file://in.txt', name: 'in' }),
        step({ index: 2, type: 'tool', name: 'word-counter', version: '1.0.0' }),
        step({ index: 3, type: 'target', uri: 'file://out.txt' }),
      ]),
    )

    expect(graph.name).toBe('basic')
    expect(graph.nodes.map((node) => [node.id, node.kind, node.name])).toEqual([
      ['basic#1', 'source', 'file://in.txt'],
      ['basic#2', 'tool', 'word-counter'],
      ['basic#3', 'target', 'file://out.txt'],
    ])
    expect(graph.edges).toEqual([
      { source: 'basic#1', target: 'basic#2' },
      { source: 'basic#2', target: 'basic#3' },
    ])
  })

  it('copies the explained detail and the DSL call site', () => {
    const graph = buildPipelineGraph(
      pipeline('basic', [
        step({
          index: 2,
          type: 'tool',
          name: 'word-counter',
          description: 'Count words',
          cardinality: '1 → 1',
          retry: { strategy: 'exp', max: 3, backoffMs: 100 },
          onError: 'dead-letter',
          concurrency: 2,
          cacheable: true,
          version: '1.2.0',
          args: [
            { name: 'input', target: 'item', direction: 'in', description: 'Text', required: true },
          ],
          annotations: [{ kind: 'tool', id: 'TL001' }],
          loc: { file: '/repo/pipelines/basic.ts', line: 12, column: 3 },
        }),
      ]),
    )

    expect(graph.nodes[0]).toMatchObject({
      kind: 'tool',
      name: 'word-counter',
      description: 'Count words',
      retry: { strategy: 'exp', max: 3, backoffMs: 100 },
      onError: 'dead-letter',
      concurrency: 2,
      cacheable: true,
      version: '1.2.0',
      loc: { file: '/repo/pipelines/basic.ts', line: 12, column: 3 },
    })
    expect(graph.nodes[0]?.args?.[0]?.name).toBe('input')
  })

  it('keeps every fork branch as a lane with prefixed ids', () => {
    const graph = buildPipelineGraph(
      pipeline('parent', [
        step({ index: 1, type: 'source', uri: 'file://in.txt' }),
        step({
          index: 2,
          type: 'fork',
          parallel: true,
          nested: [
            pipeline('left', [step({ index: 1, type: 'tool', name: 'left-tool' })]),
            pipeline('right', [step({ index: 1, type: 'tool', name: 'right-tool' })]),
          ],
        }),
      ]),
    )

    const fork = graph.nodes[1]
    expect(fork?.branches?.map((branch) => branch.name)).toEqual(['left', 'right'])
    expect(fork?.branches?.[0]?.nodes[0]?.id).toBe('parent#2::left#1')
    expect(fork?.branches?.[1]?.entry).toBe('parent#2::right#1')
  })

  it('nests subflow and split pipelines as containers', () => {
    const subflow = buildPipelineGraph(
      pipeline('outer', [
        step({
          index: 1,
          type: 'subflow',
          name: 'inner',
          nested: [pipeline('inner', [step({ index: 1, type: 'tool', name: 'inner-tool' })])],
        }),
      ]),
    )
    expect(subflow.nodes[0]?.container).toMatchObject({
      name: 'inner',
      mode: 'subflow',
      entry: 'outer#1::inner#1',
    })

    const split = buildPipelineGraph(
      pipeline('outer', [
        step({
          index: 1,
          type: 'split',
          nested: [pipeline('fan', [step({ index: 1, type: 'tool', name: 'fan-tool' })])],
        }),
      ]),
    )
    expect(split.nodes[0]?.kind).toBe('flatMap')
    expect(split.nodes[0]?.container?.mode).toBe('subflow')
  })

  it('maps batch to subflow and event URIs to the events kind', () => {
    const graph = buildPipelineGraph(
      pipeline('events', [
        step({ index: 1, type: 'source', uri: 'events://chapter' }),
        step({ index: 2, type: 'batch', name: 'batch-4', nested: [] }),
        step({ index: 3, type: 'target', uri: 'emit://done' }),
      ]),
    )

    expect(graph.nodes.map((node) => node.kind)).toEqual(['events', 'subflow', 'events'])
  })
})

describe('toGraphResponse', () => {
  it('keeps one graph per explained pipeline for a process', () => {
    const response = toGraphResponse(
      'pipelines/process.ts',
      explanation([
        pipeline('first', [step({ index: 1, type: 'source', uri: 'file://a' })]),
        pipeline('second', [step({ index: 1, type: 'source', uri: 'file://b' })]),
      ]),
    )

    expect(response.declared).toBe('pipelines/process.ts')
    expect(response.pipelines.map((graph) => graph.name)).toEqual(['first', 'second'])
  })
})
