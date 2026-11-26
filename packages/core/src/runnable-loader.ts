import { basename, extname } from 'node:path'
import { defineProcess, isPipeline } from './dsl.js'
import { importPipelineModule } from './module-loader.js'
import { isProcess } from './process.js'
import type { Pipeline, Process } from './types.js'

/** A module export that can be run directly (a pipeline or a process of pipelines). */
export type Runnable = Pipeline | Process

/** Extra loader options threaded down to `importPipelineModule`. */
export interface LoadRunnableOptions {
  /** Opaque key appended to the import specifier to defeat the ESM module cache. */
  cacheBust?: string
  /**
   * Already-imported module namespace to resolve the export from. The webui imports a pipeline
   * module once per file version and explains several exports; re-importing through the dev
   * `tsx` loader costs seconds per call, so callers that already hold the module pass it here.
   */
  module?: Record<string, unknown>
}

/**
 * Collect all exported pipelines from a module: default (or legacy `pipeline`)
 * first, then the remaining exports alphabetically, deduped by identity.
 */
export function collectPipelines(mod: Record<string, unknown>): Pipeline[] {
  const pipelines: Pipeline[] = []
  const seen = new Set<Pipeline>()

  const add = (value: unknown): void => {
    if (!isPipeline(value) || seen.has(value)) return
    seen.add(value)
    pipelines.push(value)
  }

  const primaryKey = 'default' in mod ? 'default' : 'pipeline' in mod ? 'pipeline' : undefined
  if (primaryKey) add(mod[primaryKey])
  for (const key of Object.keys(mod).sort()) {
    if (key === primaryKey) continue
    add(mod[key])
  }

  return pipelines
}

/**
 * Resolve the runnable export of a pipeline module.
 *
 * 1. `--pipeline <name>` selects exactly that export (pipeline or process).
 * 2. A process default export is run as-is.
 * 3. A pipeline default export (`mod.default ?? mod.pipeline`) runs alone.
 * 4. Otherwise every exported pipeline becomes an implicit sync process.
 *
 * `filePath` must be absolute: the CLI resolves against its cwd, a server resolves inside the
 * served root — core does neither.
 */
export async function loadRunnable(
  filePath: string,
  name?: string,
  options?: LoadRunnableOptions,
): Promise<Runnable> {
  const mod =
    options?.module ?? ((await importPipelineModule(filePath, options)) as Record<string, unknown>)

  if (name) {
    const selected = name in mod ? mod[name] : undefined
    if (isProcess(selected) || isPipeline(selected)) return selected
    // Legacy modules/tests may expose an id-only pipeline object.
    if (isLegacyPipeline(selected)) return selected
    throw new Error(
      `Invalid pipeline module: ${filePath}. (named export '${name}' not found or invalid)`,
    )
  }

  const primaryKey = 'default' in mod ? 'default' : 'pipeline' in mod ? 'pipeline' : undefined
  const primary = primaryKey ? mod[primaryKey] : undefined
  if (isProcess(primary)) return primary
  if (isPipeline(primary) || isLegacyPipeline(primary)) return primary

  const pipelines = collectPipelines(mod)
  if (pipelines.length > 0) {
    const processId = `${basename(filePath, extname(filePath))}-process`
    return defineProcess(pipelines, { id: processId })
  }

  throw new Error(
    `Invalid pipeline module: ${filePath}. Expected a default pipeline/process export or exported pipelines from definePipeline().`,
  )
}

function isLegacyPipeline(value: unknown): value is Pipeline {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string'
  )
}
