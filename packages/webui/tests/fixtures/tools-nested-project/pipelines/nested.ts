import { defineProcess } from '@mt/core'
import type { Pipeline, PipelineStep, Tool } from '@mt/core'

/**
 * Fixture for tools reachable only through nesting: subflow/batch/split children, fork branches,
 * a process export, a tool shared by the top level and a child, and a self-referencing cycle.
 */

function toolNamed(name: string): Tool<string, string> {
  return {
    name,
    version: '1.0.0',
    description: `Fixture tool ${name}`,
    async invoke(exchange) {
      return exchange
    },
  }
}

function toolStep(tool: Tool<string, string>): PipelineStep {
  return { type: 'tool', config: { name: tool.name, tool } }
}

function pipelineOf(id: string, steps: PipelineStep[]): Pipeline<string, string> {
  return { id, retry: { max: 0, backoffMs: 0, strategy: 'fixed' }, onError: 'fail-run', steps }
}

const sharedTool = toolNamed('shared-tool')
const subflowTool = toolNamed('subflow-child-tool')
const forkLeftTool = toolNamed('fork-left-tool')
const forkRightTool = toolNamed('fork-right-tool')
const splitTool = toolNamed('split-child-tool')
const batchTool = toolNamed('batch-child-tool')
const processTool = toolNamed('process-only-tool')
const cycleTool = toolNamed('cycle-tool')

const subflowChild = pipelineOf('nested-subflow-child', [
  toolStep(sharedTool),
  toolStep(subflowTool),
])
const splitChild = pipelineOf('nested-split-child', [toolStep(splitTool)])
const batchChild = pipelineOf('nested-batch-child', [toolStep(batchTool)])
const forkLeft = pipelineOf('nested-fork-left', [toolStep(forkLeftTool)])
const forkRight = pipelineOf('nested-fork-right', [toolStep(forkRightTool)])

const cyclic = pipelineOf('nested-cycle', [toolStep(cycleTool)])
cyclic.steps.push({ type: 'subflow', config: { pipeline: cyclic } })

export const nested: Pipeline<string, string> = pipelineOf('nested', [
  toolStep(sharedTool),
  { type: 'subflow', config: { pipeline: subflowChild } },
  { type: 'split', config: { pipeline: splitChild } },
  { type: 'batch', config: { pipeline: batchChild } },
  { type: 'fork', config: { pipelines: [forkLeft, forkRight], parallel: true } },
  { type: 'subflow', config: { pipeline: cyclic } },
])

const processPipeline = pipelineOf('nested-process-pipeline', [toolStep(processTool)])

export default defineProcess([processPipeline], { id: 'nested-process' })
