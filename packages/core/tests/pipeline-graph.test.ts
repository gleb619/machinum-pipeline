import { describe, expect, it } from 'vitest'
import type { ExplainedPipeline, ExplainedStep } from '../src/pipeline-explanation.js'
import { buildPipelineGraph } from '../src/pipeline-graph.js'

function step(
  partial: Partial<ExplainedStep> & Pick<ExplainedStep, 'index' | 'type'>,
): ExplainedStep {
  return {
    stepIdName: partial.type,
    stepIdPattern: `${partial.type}-<seq>`,
    description: '',
    cardinality: '1 → 1',
    ...partial,
  }
}

function pipeline(steps: ExplainedStep[]): ExplainedPipeline {
  return {
    id: 'books',
    retry: { strategy: 'exp', max: 3, backoffMs: 100 },
    onError: 'fail-run',
    stepCount: steps.length,
    steps,
  }
}

describe('buildPipelineGraph', () => {
  it('numbers nodes <pipelineId>#<1-based index> and chains consecutive edges', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({ index: 1, type: 'source', uri: 'file://book.md' }),
        step({ index: 2, type: 'target', uri: 'file://out.md' }),
      ]),
    )
    expect(graph.name).toBe('books')
    expect(graph.nodes.map((node) => node.id)).toEqual(['books#1', 'books#2'])
    expect(graph.edges).toEqual([{ source: 'books#1', target: 'books#2' }])
  })

  it('maps every engine step type onto a UI kind', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({ index: 1, type: 'source', uri: 'a://in' }),
        step({ index: 2, type: 'tool', name: 'chapterValidator' }),
        step({ index: 3, type: 'flatmap' }),
        step({ index: 4, type: 'split', name: 'paragraphs' }),
        step({ index: 5, type: 'tap' }),
        step({ index: 6, type: 'subflow' }),
        step({ index: 7, type: 'batch' }),
        step({ index: 8, type: 'fork' }),
        step({ index: 9, type: 'filter', name: 'big-chapters' }),
        step({ index: 10, type: 'target', uri: 'b://out' }),
      ]),
    )
    expect(graph.nodes.map((node) => [node.step, node.kind])).toEqual([
      ['source', 'source'],
      ['tool', 'tool'],
      ['flatmap', 'flatMap'],
      ['split', 'flatMap'],
      ['tap', 'tap'],
      ['subflow', 'subflow'],
      ['batch', 'subflow'],
      ['fork', 'fork'],
      ['filter', 'tool'],
      ['target', 'target'],
    ])
  })

  it('labels source/target nodes with the expanded URI', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({ index: 1, type: 'source', uri: 'file://book.md' }),
        step({ index: 2, type: 'target', uri: 'file://out.md' }),
      ]),
    )
    expect(graph.nodes.map((node) => node.name)).toEqual(['file://book.md', 'file://out.md'])
  })

  it('labels subflow/fork/batch nodes with the nested pipeline id, then the raw type', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({ index: 1, type: 'subflow', nested: [pipeline([])] }),
        step({ index: 2, type: 'batch' }),
        step({ index: 3, type: 'fork', name: 'branches' }),
      ]),
    )
    expect(graph.nodes.map((node) => node.name)).toEqual(['books', 'batch', 'branches'])
  })

  it('falls back to the configured name, then the raw type, for tool steps', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({ index: 1, type: 'tool', name: 'chapterValidator' }),
        step({ index: 2, type: 'tool' }),
      ]),
    )
    expect(graph.nodes.map((node) => node.name)).toEqual(['chapterValidator', 'tool'])
  })

  it('emits no nodes and no edges for a pipeline without steps', () => {
    expect(buildPipelineGraph(pipeline([]))).toEqual({ name: 'books', nodes: [], edges: [] })
  })

  it('copies the explanation description and step policies onto the node', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({
          index: 1,
          type: 'source',
          uri: 'file://book.md',
          description: 'Reads the book.',
        }),
        step({
          index: 2,
          type: 'tool',
          name: 'translate',
          description: 'Translates one chapter.',
          retry: { strategy: 'exp', max: 4, backoffMs: 250, maxBackoffMs: 10_000 },
          onError: 'dead-letter',
          concurrency: 3,
          cacheable: true,
          idempotent: false,
        }),
      ]),
    )

    expect(graph.nodes[0]).toMatchObject({
      description: 'Reads the book.',
      uri: 'file://book.md',
    })
    expect(graph.nodes[1]).toMatchObject({
      description: 'Translates one chapter.',
      retry: { strategy: 'exp', max: 4, backoffMs: 250, maxBackoffMs: 10_000 },
      onError: 'dead-letter',
      concurrency: 3,
      cacheable: true,
      idempotent: false,
    })
    expect(graph.nodes[1]).not.toHaveProperty('uri')
  })

  it('omits empty optional detail fields to keep the wire JSON small', () => {
    const graph = buildPipelineGraph(pipeline([step({ index: 1, type: 'tap', description: '' })]))
    expect(graph.nodes[0]).not.toHaveProperty('description')
    expect(graph.nodes[0]).not.toHaveProperty('retry')
    expect(graph.nodes[0]).not.toHaveProperty('onError')
    expect(graph.nodes[0]).not.toHaveProperty('concurrency')
    expect(graph.nodes[0]).not.toHaveProperty('cacheable')
    expect(graph.nodes[0]).not.toHaveProperty('idempotent')
  })

  it('never emits loc in v1', () => {
    const graph = buildPipelineGraph(pipeline([step({ index: 1, type: 'tool', name: 't' })]))
    expect(graph.nodes[0]).not.toHaveProperty('loc')
  })
})
