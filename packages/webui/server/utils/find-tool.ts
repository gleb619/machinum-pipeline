import { importPipelineModule, isPipeline, toolsOf } from '@mt/core'
import type { Tool } from '@mt/core'
import { withProjectRootEnv } from './project-root-env.js'

/**
 * Locate one tool step inside the exported pipelines of an already-resolved module file.
 *
 * The route only needs the match; ambiguity handling (a tool used by several pipelines) is the
 * caller's policy. The pipeline/tool walkers themselves live in `@mt/core` so cli, webui and mcp
 * share one implementation.
 */
export interface ToolStepMatch {
  tool: Tool<unknown, unknown>
  pipelineId: string
  /** Absolute path of the module the tool step was found in. */
  pipelinePath: string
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
