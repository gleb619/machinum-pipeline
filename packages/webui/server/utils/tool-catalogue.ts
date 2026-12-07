import { annotationsOf, discoverPipelines, importPipelineModule, isProcess } from '@mt/core'
import type { CategoryAnnotation, Pipeline, Tool, ToolArg } from '@mt/core'
import { isPipeline, toolsOf } from './find-tool.js'
import { withProjectRootEnv } from './project-root-env.js'

/**
 * Tool catalogue for the registry screen (`GET /api/tools`).
 *
 * Same merge as `mt tools list`, restricted to what the served project can show: the backend may
 * only import `@mt/core` (`tests/layers.arch.test.ts`), so the `@mt/tools` built-in barrel is not
 * reachable here and a built-in only appears when a declared pipeline uses it. A project's own
 * tools always appear, which is what the screen is for.
 */

/** One declared argument of a tool (`Tool.args`), normalised for rendering. */
export interface ToolRegistryArg {
  name: string
  target: ToolArg['target']
  direction: NonNullable<ToolArg['direction']>
  type: string | null
  required: boolean
  default: string | null
  description: string
}

/** One registry row: a tool plus where the project uses it. */
export interface ToolRegistryEntry {
  name: string
  /** Declared path of the first pipeline module that uses the tool. */
  source: string
  version: string
  /** Union of every `category([...])` annotation, in declaration order. */
  categories: string[]
  description: string | null
  cacheable: boolean
  idempotent: boolean
  args: ToolRegistryArg[]
  /** Declared paths of every pipeline module that uses the tool. */
  usedBy: string[]
}

export interface ToolRegistry {
  schemaVersion: 1
  tools: ToolRegistryEntry[]
  /** Per-module load failures; a broken pipeline never hides the rest of the catalogue. */
  warnings: string[]
}

/** Tool description: the `tool(TL###)` annotation wins over `Tool.description`. */
function descriptionOf(tool: Tool<unknown, unknown>): string | null {
  for (const annotation of annotationsOf(tool)) {
    if (annotation.kind !== 'tool') continue
    const description = 'description' in annotation ? annotation.description : undefined
    if (description) return description
  }
  return tool.description || null
}

/** Every category the tool is annotated with, de-duplicated. */
function categoriesOf(tool: Tool<unknown, unknown>): string[] {
  const categories = new Set<string>()
  for (const annotation of annotationsOf(tool)) {
    if (annotation.kind !== 'category') continue
    for (const category of (annotation as CategoryAnnotation).categories) categories.add(category)
  }
  return [...categories]
}

function argOf(arg: ToolArg): ToolRegistryArg {
  return {
    name: arg.name,
    target: arg.target,
    direction: arg.direction ?? 'in',
    type: arg.type ?? null,
    required: arg.required === true,
    default: arg.default ?? null,
    description: arg.description,
  }
}

/** Merge one tool occurrence into the catalogue, keeping the first sighting's metadata. */
function addTool(
  byName: Map<string, ToolRegistryEntry>,
  tool: Tool<unknown, unknown>,
  declared: string,
): void {
  const existing = byName.get(tool.name)
  if (existing) {
    if (!existing.usedBy.includes(declared)) existing.usedBy.push(declared)
    return
  }
  byName.set(tool.name, {
    name: tool.name,
    source: declared,
    version: tool.version,
    categories: categoriesOf(tool),
    description: descriptionOf(tool),
    cacheable: tool.cacheable === true,
    idempotent: tool.idempotent === true,
    args: (tool.args ?? []).map(argOf),
    usedBy: [declared],
  })
}

/** Every pipeline a module exports directly or through a `defineProcess([...])` export. */
function exportedPipelines(module: Record<string, unknown>): Pipeline[] {
  const pipelines: Pipeline[] = []
  const seen = new Set<Pipeline>()
  const push = (pipeline: Pipeline): void => {
    if (seen.has(pipeline)) return
    seen.add(pipeline)
    pipelines.push(pipeline)
  }
  for (const value of Object.values(module)) {
    if (isPipeline(value)) push(value)
    else if (isProcess(value)) for (const pipeline of value.pipelines) push(pipeline)
  }
  return pipelines
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Catalogue of the tools used by the project's declared pipelines, sorted by name.
 *
 * Loads every declared module (top-level code runs, like `mt explain`); a module that fails to
 * import is reported in `warnings` and skipped. Node caches the module graph, so a reload of the
 * screen is cheap until the server restarts.
 */
export async function buildToolRegistry(projectRoot: string): Promise<ToolRegistry> {
  const warnings: string[] = []
  const byName = new Map<string, ToolRegistryEntry>()

  const discovered = await discoverPipelines(projectRoot)
  for (const entry of discovered) {
    let pipelines: Pipeline[]
    try {
      // Top-level pipeline code may read mt.json through MT_PROJECT_ROOT, which is not the
      // server's cwd; pin it while the module loads (same rule as `findToolStep`).
      pipelines = await withProjectRootEnv(projectRoot, async () =>
        exportedPipelines(await importPipelineModule(entry.path)),
      )
    } catch (error) {
      warnings.push(`${entry.declared}: ${messageOf(error)}`)
      continue
    }
    for (const pipeline of pipelines) {
      for (const tool of toolsOf(pipeline)) addTool(byName, tool, entry.declared)
    }
  }

  const tools = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
  for (const tool of tools) tool.usedBy.sort((a, b) => a.localeCompare(b))
  return { schemaVersion: 1, tools, warnings }
}
