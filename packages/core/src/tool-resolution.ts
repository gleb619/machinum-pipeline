import { resolve } from 'node:path'
import { discoverPipelines } from './discovery.js'
import { isPipeline } from './dsl/pipeline-utils.js'
import { importPipelineModule } from './module-loader.js'
import type { Pipeline, PipelineStep, Tool } from './types.js'

/** One tool use: the tool instance, plus the pipeline that declares it. */
export interface ToolMatch {
  tool: Tool<unknown, unknown>
  pipelineId: string
  /** Absolute path of the pipeline module the tool was found in (absent for built-ins). */
  pipelinePath?: string
}

/** True when the value looks like a Tool (name + invoke). */
export function isTool(value: unknown): value is Tool<unknown, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { name?: unknown; invoke?: unknown }
  return typeof candidate.name === 'string' && typeof candidate.invoke === 'function'
}

/** Child pipelines nested in one step: subflow/split/batch carry one, fork carries one or many. */
function childPipelines(step: PipelineStep): Pipeline[] {
  if (
    step.type !== 'subflow' &&
    step.type !== 'split' &&
    step.type !== 'batch' &&
    step.type !== 'fork'
  ) {
    return []
  }
  const config = step.config as { pipeline?: unknown; pipelines?: unknown }
  const children: Pipeline[] = []
  if (isPipeline(config.pipeline)) children.push(config.pipeline)
  if (Array.isArray(config.pipelines)) {
    for (const candidate of config.pipelines) {
      if (isPipeline(candidate)) children.push(candidate)
    }
  }
  return children
}

function collectTools(
  pipeline: Pipeline,
  tools: Tool<unknown, unknown>[],
  visited: Set<Pipeline>,
): void {
  if (visited.has(pipeline)) return
  visited.add(pipeline)
  for (const step of pipeline.steps as PipelineStep[]) {
    if (step.type === 'tool') {
      const tool = (step.config as { tool?: unknown }).tool
      if (isTool(tool)) tools.push(tool)
      continue
    }
    for (const child of childPipelines(step)) collectTools(child, tools, visited)
  }
}

/**
 * Tool instances used anywhere in one pipeline, in declaration order.
 *
 * Walks nested subflows, split/batch children and fork branches. A `Set` of visited pipelines
 * stops a self-referencing cycle from recursing forever.
 */
export function toolsOf(pipeline: Pipeline): Tool<unknown, unknown>[] {
  const tools: Tool<unknown, unknown>[] = []
  collectTools(pipeline, tools, new Set())
  return tools
}

/**
 * Pipeline files to scan: the single `--pipeline` file, or every pipeline declared in mt.json
 * (discoverPipelines). Errors from a pipeline file that fails to load propagate to the caller.
 */
async function pipelineFiles(projectRoot: string, pipelineFile?: string): Promise<string[]> {
  if (pipelineFile) return [resolve(projectRoot, pipelineFile)]
  const discovered = await discoverPipelines(projectRoot)
  return discovered.map((entry) => entry.path)
}

/**
 * Names of all tools used by the scanned pipelines (unique, sorted). Powers the
 * "Unknown tool" hint of `mt tool <name>`.
 */
export async function listToolNames(projectRoot: string, pipelineFile?: string): Promise<string[]> {
  const names = new Set<string>()
  for (const match of await listToolMatches(projectRoot, pipelineFile)) {
    names.add(match.tool.name)
  }
  return [...names].sort()
}

/**
 * Every tool use of the scanned pipelines — one match per (pipeline, tool) pair,
 * sorted by tool name and then pipeline id. Powers the catalogue of `mt tools list`.
 */
export async function listToolMatches(
  projectRoot: string,
  pipelineFile?: string,
): Promise<ToolMatch[]> {
  const matches: ToolMatch[] = []
  for (const file of await pipelineFiles(projectRoot, pipelineFile)) {
    const mod = await importPipelineModule(file)
    for (const value of Object.values(mod)) {
      if (!isPipeline(value)) continue
      for (const tool of toolsOf(value)) {
        matches.push({ tool, pipelineId: value.id, pipelinePath: file })
      }
    }
  }
  return matches.sort(
    (a, b) => a.tool.name.localeCompare(b.tool.name) || a.pipelineId.localeCompare(b.pipelineId),
  )
}

/**
 * Find a tool by name, scanning the tool steps of the project's pipelines.
 * Returns undefined when no pipeline uses a tool with that name; throws when the name is
 * ambiguous (used by more than one pipeline) — pass `pipelineFile` to disambiguate.
 */
export async function findTool(
  projectRoot: string,
  name: string,
  pipelineFile?: string,
): Promise<ToolMatch | undefined> {
  const matches = (await listToolMatches(projectRoot, pipelineFile)).filter(
    (match) => match.tool.name === name,
  )
  if (matches.length > 1) {
    const sources = matches.map((match) => `${match.pipelineId} (${match.pipelinePath})`)
    throw new Error(
      `Tool '${name}' is ambiguous — used by multiple pipelines: ${sources.join(', ')}. Re-run with --pipeline <file>.`,
    )
  }
  return matches[0]
}
