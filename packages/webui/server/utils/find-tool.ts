import { importPipelineModule } from '@mt/core'
import type { Pipeline, PipelineStep, Tool } from '@mt/core'
import { withProjectRootEnv } from './project-root-env.js'

/**
 * Locate one tool step inside the exported pipelines of an already-resolved module file.
 *
 * Mirrors the small helper `packages/cli/src/utils/find-tool.ts` uses for `mt tool`, but stays
 * inside the webui: import layers forbid `webui/` -> `cli/`, so the helper is duplicated rather
 * than shared. The route only needs the match; ambiguity handling (a tool used by several
 * pipelines) is the caller's policy.
 */
export interface ToolStepMatch {
  tool: Tool<unknown, unknown>
  pipelineId: string
  /** Absolute path of the module the tool step was found in. */
  pipelinePath: string
}

/** True when the value looks like a Pipeline (id + steps), regardless of how it was built. */
export function isPipeline(value: unknown): value is Pipeline {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { id?: unknown; steps?: unknown }
  return typeof candidate.id === 'string' && Array.isArray(candidate.steps)
}

/** True when the value looks like a Tool (name + invoke). */
function isTool(value: unknown): value is Tool<unknown, unknown> {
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
 * Find the tool step named `toolName` in the exported pipelines of `pipelinePath`.
 *
 * With `pipelineName`, only that named export is inspected. Without it, the first exported
 * pipeline that uses the tool wins — the same "first match" fallback `mt tool` uses when the
 * caller did not disambiguate. A missing export or tool returns `undefined`; a module that fails
 * to load rejects so the route can report it.
 */
export async function findToolStep(
  pipelinePath: string,
  toolName: string,
  pipelineName?: string,
  projectRoot?: string,
): Promise<ToolStepMatch | undefined> {
  // Top-level pipeline code may read mt.json through a helper that honours MT_PROJECT_ROOT;
  // the server's cwd is not the served project, so pin it while the module loads.
  const loadModule = () => importPipelineModule(pipelinePath)
  const module = (await (projectRoot === undefined
    ? loadModule()
    : withProjectRootEnv(projectRoot, loadModule))) as Record<string, unknown>

  if (pipelineName !== undefined) {
    const candidate = Object.prototype.hasOwnProperty.call(module, pipelineName)
      ? module[pipelineName]
      : undefined
    if (!isPipeline(candidate)) return undefined
    const tool = toolsOf(candidate).find((entry) => entry.name === toolName)
    return tool ? { tool, pipelineId: candidate.id, pipelinePath } : undefined
  }

  for (const value of Object.values(module)) {
    if (!isPipeline(value)) continue
    const tool = toolsOf(value).find((entry) => entry.name === toolName)
    if (tool) return { tool, pipelineId: value.id, pipelinePath }
  }
  return undefined
}
