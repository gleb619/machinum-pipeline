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

describe('buildPipelineGraph fork branches', () => {
  function branchPipeline(id: string, steps: ExplainedStep[]): ExplainedPipeline {
    return { ...pipeline(steps), id }
  }

  it('keeps every nested fork pipeline as a parallel branch with entry/exit', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({ index: 1, type: 'source', uri: 'file://in.md' }),
        step({
          index: 2,
          type: 'fork',
          nested: [
            branchPipeline('translate', [
              step({ index: 1, type: 'tool', name: 'translate' }),
              step({ index: 2, type: 'tool', name: 'polish' }),
            ]),
            branchPipeline('summarize', [step({ index: 1, type: 'tool', name: 'summarize' })]),
            branchPipeline('review', [
              step({ index: 1, type: 'tool', name: 'review' }),
              step({ index: 2, type: 'tool', name: 'score' }),
            ]),
          ],
        }),
        step({ index: 3, type: 'target', uri: 'file://out.md' }),
      ]),
    )

    const fork = graph.nodes[1]
    expect(fork?.kind).toBe('fork')
    const branches = fork?.branches ?? []
    expect(branches.map((branch) => branch.name)).toEqual(['translate', 'summarize', 'review'])
    expect(branches.map((branch) => branch.pipelineId)).toEqual([
      'translate',
      'summarize',
      'review',
    ])
    expect(branches.map((branch) => branch.nodes.length)).toEqual([2, 1, 2])
    expect(branches[0]?.entry).toBe(branches[0]?.nodes[0]?.id)
    expect(branches[0]?.exit).toBe(branches[0]?.nodes[1]?.id)
    // A single-node branch uses the same id for entry and exit.
    expect(branches[1]?.entry).toBe(branches[1]?.exit)
    expect(branches[0]?.edges).toEqual([
      { source: branches[0]?.nodes[0]?.id, target: branches[0]?.nodes[1]?.id },
    ])
    // The parent chain still runs through the fork node itself.
    expect(graph.edges).toEqual([
      { source: 'books#1', target: 'books#2' },
      { source: 'books#2', target: 'books#3' },
    ])
  })

  it('prefixes branch ids with the fork node id so every id is globally unique', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({
          index: 1,
          type: 'fork',
          nested: [
            branchPipeline('a', [step({ index: 1, type: 'tool', name: 'a1' })]),
            branchPipeline('b', [step({ index: 1, type: 'tool', name: 'b1' })]),
          ],
        }),
      ]),
    )

    const branchIds = graph.nodes[0]?.branches?.flatMap((branch) =>
      branch.nodes.map((node) => node.id),
    )
    expect(branchIds).toEqual(['books#1::a#1', 'books#1::b#1'])
    const allIds = [graph.nodes.map((node) => node.id), branchIds ?? []].flat()
    expect(new Set(allIds).size).toBe(allIds.length)
  })

  it('recurses into a fork nested inside a fork branch', () => {
    const inner = branchPipeline('innerFork', [
      step({
        index: 1,
        type: 'fork',
        nested: [branchPipeline('deep', [step({ index: 1, type: 'tool', name: 'deep-tool' })])],
      }),
    ])
    const graph = buildPipelineGraph(pipeline([step({ index: 1, type: 'fork', nested: [inner] })]))

    const outerBranch = graph.nodes[0]?.branches?.[0]
    expect(outerBranch?.nodes[0]?.id).toBe('books#1::innerFork#1')
    const deep = outerBranch?.nodes[0]?.branches?.[0]
    expect(deep?.name).toBe('deep')
    expect(deep?.entry).toBe('books#1::innerFork#1::deep#1')
    expect(deep?.nodes[0]?.name).toBe('deep-tool')
  })

  it('omits branches for a fork without nested pipelines and for every other step', () => {
    const graph = buildPipelineGraph(
      pipeline([step({ index: 1, type: 'fork' }), step({ index: 2, type: 'subflow' })]),
    )
    expect(graph.nodes[0]).not.toHaveProperty('branches')
    expect(graph.nodes[1]).not.toHaveProperty('branches')
  })

  it('preserves branch node order', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({
          index: 1,
          type: 'fork',
          nested: [
            branchPipeline('ordered', [
              step({ index: 1, type: 'tool', name: 'first' }),
              step({ index: 2, type: 'tool', name: 'second' }),
              step({ index: 3, type: 'tool', name: 'third' }),
            ]),
          ],
        }),
      ]),
    )
    expect(graph.nodes[0]?.branches?.[0]?.nodes.map((node) => node.name)).toEqual([
      'first',
      'second',
      'third',
    ])
  })
})

describe('buildPipelineGraph event endpoints', () => {
  it('gives events:// and emit:// endpoints their own kind and keeps the uri', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({ index: 1, type: 'source', uri: 'events://chapterReady' }),
        step({ index: 2, type: 'tool', name: 'translate' }),
        step({ index: 3, type: 'target', uri: 'emit://chapterReady' }),
      ]),
    )
    expect(graph.nodes.map((node) => [node.step, node.kind])).toEqual([
      ['source', 'events'],
      ['tool', 'tool'],
      ['target', 'events'],
    ])
    expect(graph.nodes[0]?.name).toBe('events://chapterReady')
    expect(graph.nodes[0]?.uri).toBe('events://chapterReady')
    expect(graph.nodes[2]?.name).toBe('emit://chapterReady')
    expect(graph.nodes[2]?.uri).toBe('emit://chapterReady')
  })

  it('leaves non-event endpoints on source/target', () => {
    const graph = buildPipelineGraph(
      pipeline([
        step({ index: 1, type: 'source', uri: 'file://in.md' }),
        step({ index: 2, type: 'target', uri: 'console://' }),
        step({ index: 3, type: 'tool', name: 'no-uri' }),
      ]),
    )
    expect(graph.nodes.map((node) => node.kind)).toEqual(['source', 'target', 'tool'])
  })
})
