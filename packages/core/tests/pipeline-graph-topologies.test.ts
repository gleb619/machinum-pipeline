import { describe, expect, it } from 'vitest'
import { defineTool } from '../src/dsl.js'
import type { ExplainedPipeline } from '../src/pipeline-explanation.js'
import type { EffectiveDefaults } from '../src/pipeline-explanation/settings.js'
import { explainPipeline } from '../src/pipeline-explanation/steps.js'
import {
  type PipelineGraph,
  type PipelineGraphNode,
  buildPipelineGraph,
} from '../src/pipeline-graph.js'
import type { Pipeline, PipelineStep } from '../src/types.js'

/**
 * Topologies copied from `samples/sample1-tutorial/pipelines` (pipe04/05/07). The samples import
 * `@mt/tools`, so the tests rebuild the same pipeline shapes with tiny tools; the graph builder
 * only reads step configs, names and nested pipelines.
 */

const defaults: EffectiveDefaults = {
  retry: { strategy: 'exp', max: 3, backoffMs: 1000 },
  onError: 'fail-run',
  concurrency: 4,
}

let seq = 0
function tool(name: string): PipelineStep {
  const instance = defineTool<unknown, unknown>({
    name,
    version: '1.0.0',
    description: `${name} test tool`,
    async invoke(env) {
      return env
    },
  })
  return { type: 'tool', config: { tool: instance, name: `${name}-${++seq}` } }
}

function flatMap(): PipelineStep {
  return { type: 'flatmap', config: { fn: (item: unknown) => [item] } }
}

function source(uri: string): PipelineStep {
  return { type: 'source', config: { uri } }
}

function target(uri: string): PipelineStep {
  return { type: 'target', config: { uri } }
}

function subflow(child: Pipeline): PipelineStep {
  return { type: 'subflow', config: { pipeline: child } }
}

function splitSubflow(uri: string, child: Pipeline): PipelineStep {
  return {
    type: 'split',
    config: {
      splitter: {
        name: `${uri} splitter`,
        async split() {
          return []
        },
      },
      splitterType: uri,
      pipeline: child,
    },
  }
}

function batch(size: number, child: Pipeline): PipelineStep {
  return { type: 'batch', config: { size, pipeline: child } }
}

function fork(branches: Pipeline[]): PipelineStep {
  return { type: 'fork', config: { pipelines: branches, parallel: true } }
}

function pipeline(id: string, steps: PipelineStep[]): Pipeline {
  return { id, steps, retry: { strategy: 'exp', max: 3, backoffMs: 1000 }, onError: 'fail-run' }
}

function explained(p: Pipeline): ExplainedPipeline {
  return explainPipeline(p, {}, defaults, [])
}

/** Flattened edge view: exactly what the UI draws after expanding branches and containers. */
function drawnEdges(graph: PipelineGraph): Array<{ source: string; target: string }> {
  const out: Array<{ source: string; target: string }> = []
  const walk = (
    nodes: readonly PipelineGraphNode[],
    edges: ReadonlyArray<{ source: string; target: string }>,
  ): void => {
    const containerEntry = new Map<string, string>()
    const containerExit = new Map<string, string>()
    for (const node of nodes) {
      if (node.container && node.container.nodes.length > 0) {
        containerEntry.set(node.id, node.container.entry)
        containerExit.set(node.id, node.container.exit)
      }
    }
    for (const edge of edges) {
      out.push({
        source: containerExit.get(edge.source) || edge.source,
        target: containerEntry.get(edge.target) || edge.target,
      })
    }
    for (const node of nodes) {
      if (node.container && node.container.nodes.length > 0) {
        walk(node.container.nodes, node.container.edges)
      }
      if (node.branches && node.branches.length > 0) {
        const index = nodes.findIndex((candidate) => candidate.id === node.id)
        const next = nodes[index + 1]?.id
        for (const branch of node.branches) {
          if (branch.entry) out.push({ source: node.id, target: branch.entry })
          walk(branch.nodes, branch.edges)
          if (branch.exit && next) out.push({ source: branch.exit, target: next })
        }
      }
    }
  }
  walk(graph.nodes, graph.edges)
  return out
}

/**
 * Every declared node must be referenced by a drawn edge. An expanded container owner is the
 * exception: the UI draws its children and the edge points at the container entry instead.
 */
function orphanNodes(graph: PipelineGraph): string[] {
  const all: string[] = []
  const owners = new Set<string>()
  const collect = (nodes: readonly PipelineGraphNode[]): void => {
    for (const node of nodes) {
      all.push(node.id)
      if (node.container && node.container.nodes.length > 0) {
        owners.add(node.id)
        collect(node.container.nodes)
      }
      for (const branch of node.branches ?? []) collect(branch.nodes)
    }
  }
  collect(graph.nodes)
  const linked = new Set<string>()
  for (const edge of drawnEdges(graph)) {
    linked.add(edge.source)
    linked.add(edge.target)
  }
  return all.filter((id) => !linked.has(id) && !owners.has(id))
}

describe('pipe04-forks topology', () => {
  const countBranch = pipeline('pipe04-counts', [tool('markdownStatsTool'), tool('renderStats')])
  const reorderBranch = pipeline('pipe04-line-order', [tool('reorderLines')])
  const commasBranch = pipeline('pipe04-commas', [tool('replaceDots')])
  const graph = buildPipelineGraph(
    explained(
      pipeline('pipe04-forks', [
        source('jsonl://./jsonl/entities.jsonl'),
        fork([countBranch, reorderBranch, commasBranch]),
        target('md://./chapters/chapter-views/'),
      ]),
    ),
  )

  it('names the fork after the step, not its first branch', () => {
    const forkNode = graph.nodes[1]
    expect(forkNode?.kind).toBe('fork')
    expect(forkNode?.name).toBe('fork')
    expect(forkNode?.parallel).toBe(true)
    expect(forkNode?.parallelNote).toBe('branches run in parallel')
  })

  it('fans out from the fork node to every branch entry, then joins the target', () => {
    const forkNode = graph.nodes[1]
    const branches = forkNode?.branches ?? []
    expect(branches.map((branch) => branch.pipelineId)).toEqual([
      'pipe04-counts',
      'pipe04-line-order',
      'pipe04-commas',
    ])
    const fanOut = drawnEdges(graph).filter(
      (edge) => edge.source === forkNode?.id && edge.target !== graph.nodes[2]?.id,
    )
    expect(fanOut.map((edge) => edge.target)).toEqual(branches.map((branch) => branch.entry))
    const joins = drawnEdges(graph).filter(
      (edge) => edge.target === graph.nodes[2]?.id && edge.source !== forkNode?.id,
    )
    expect(joins.map((edge) => edge.source)).toEqual(branches.map((branch) => branch.exit))
  })

  it('leaves no orphan node behind', () => {
    expect(orphanNodes(graph)).toEqual([])
  })
})

describe('pipe05-chunks-ladder topology', () => {
  const chunkPipe = pipeline('pipe05-chunks', [tool('countChunks'), target('chunks://ladder')])
  const documentStage = pipeline('pipe05-documents', [
    source('jsonl://./jsonl/ladder.jsonl'),
    tool('chapterDocBuild'),
    tool('chapterIndexer'),
    tool('chapterDocEmit'),
    target('md://./chapters/ladder-chapters'),
  ])
  const chunksStage = pipeline('pipe05-chunks-stage', [
    source('md://./chapters/ladder-chapters'),
    splitSubflow('chunks://', chunkPipe),
  ])
  const summaryChild = pipeline('pipe05-summary-child', [
    tool('logLadderCounts'),
    flatMap(),
    tool('mdOutputEmitter'),
    target('md://./chapters'),
  ])
  const summaryStage = pipeline('pipe05-summary', [
    source('words://ladder'),
    batch(10_000, summaryChild),
  ])
  const ladder = pipeline('pipe05-ladder', [
    subflow(documentStage),
    subflow(chunksStage),
    subflow(summaryStage),
  ])
  const graph = buildPipelineGraph(explained(ladder))

  it('nests every level of the ladder: stage -> batch -> child pipeline', () => {
    const stage = graph.nodes[2]
    const batchNode = stage?.container?.nodes[1]
    expect(batchNode?.kind).toBe('subflow')
    expect(batchNode?.step).toBe('batch')
    expect(batchNode?.container?.pipelineId).toBe('pipe05-summary-child')
    expect(batchNode?.container?.size).toBe(10_000)
    expect(batchNode?.container?.nodes).toHaveLength(4)
    expect(batchNode?.description).toContain("run nested pipeline 'pipe05-summary-child'")
    expect(batchNode?.cardinality).toBe('N → N (members patched)')
  })

  it('links the nested child entry/exit and every stage', () => {
    expect(drawnEdges(graph)).toEqual(
      expect.arrayContaining([
        {
          source: graph.nodes[0]?.container?.exit,
          target: graph.nodes[1]?.container?.entry,
        },
        {
          source: graph.nodes[1]?.container?.exit,
          target: graph.nodes[2]?.container?.entry,
        },
      ]),
    )
    const stage = graph.nodes[2]?.container
    expect(stage?.entry).toBe(stage?.nodes[0]?.id)
    expect(stage?.exit).toBe(stage?.nodes[1]?.id)
    const batchNode = stage?.nodes[1]?.container
    expect(batchNode?.entry).toBe(batchNode?.nodes[0]?.id)
    expect(batchNode?.exit).toBe(batchNode?.nodes.at(-1)?.id)
    expect(orphanNodes(graph)).toEqual([])
  })

  it('shows the split-form subflow child pipeline under its fan-out node', () => {
    const stage = graph.nodes[1]?.container
    const split = stage?.nodes[1]
    expect(split?.kind).toBe('flatMap')
    expect(split?.step).toBe('split')
    expect(split?.container?.pipelineId).toBe('pipe05-chunks')
    expect(split?.container?.nodes).toHaveLength(2)
    expect(split?.description).toContain("run nested pipeline 'pipe05-chunks'")
    expect(split?.cardinality).toBe('1 → N (parent stream preserved)')
  })

  it('explains every nested flatMap rather than hiding it', () => {
    const names: string[] = []
    const walk = (p: ExplainedPipeline): void => {
      for (const step of p.steps) {
        names.push(step.type)
        for (const child of step.nested ?? []) walk(child)
      }
    }
    const root = explained(ladder)
    walk(root)
    expect(names).toContain('flatmap')
    const summary = root.steps[2]?.nested?.[0]
    const child = summary?.steps[1]?.nested?.[0]
    const flat = child?.steps[1]
    expect(flat?.type).toBe('flatmap')
    expect(flat?.cardinality).toBe('1 → N')
    expect(flat?.description).toContain('fan out 1 → N using callback')
  })
})

describe('pipe07-normalize-analyze topology', () => {
  const analyzeChild = pipeline('pipe07-analyze-child', [
    tool('heuristicSummaryTool'),
    tool('llmSummaryWithFallback'),
    tool('glossaryExtractor'),
    tool('termTagger'),
    tool('analyzeOutputs'),
    target('@chapters'),
  ])
  const normalize = pipeline('pipe07-normalize', [
    source('jsonl://./jsonl/input.jsonl'),
    tool('chapterRecordMapper'),
    tool('textNormalizer'),
    tool('lineTextToMarkdown'),
    tool('markdownFormatter'),
    target('@en'),
  ])
  const analyze = pipeline('pipe07-analyze', [source('@en'), batch(100_000, analyzeChild)])
  const graph = buildPipelineGraph(
    explained(pipeline('pipe07-normalize-analyze', [subflow(normalize), subflow(analyze)])),
  )

  it('keeps the batch child pipeline wired to its source', () => {
    const analyzeNode = graph.nodes[1]
    const batchNode = analyzeNode?.container?.nodes[1]
    expect(batchNode?.container?.pipelineId).toBe('pipe07-analyze-child')
    expect(batchNode?.container?.nodes).toHaveLength(6)
    const edges = drawnEdges(graph)
    expect(edges).toEqual(
      expect.arrayContaining([
        { source: analyzeNode?.container?.nodes[0]?.id, target: batchNode?.container?.entry },
      ]),
    )
    expect(orphanNodes(graph)).toEqual([])
  })
})
