import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  buildExplanation,
  buildPipelineGraph,
  importPipelineModule,
  isPipeline,
  isProcess,
} from '@mt/core'
import type { PipelineGraph } from '@mt/core'

interface CacheEntry {
  pipelineMtimeMs: number
  pipelineSize: number
  configMtimeMs: number
  graphs: PipelineGraph[]
}

/**
 * One in-process graph per pipeline in a declared runnable, invalidated when the pipeline file or
 * `mt.json` changes (`mtimeMs` + size). The cache is per server process: Nitro dev and `mt serve`
 * each have their own and there is no cross-process invalidation.
 */
const cache = new Map<string, CacheEntry>()
/** In-flight builds, so two simultaneous requests import the module once. */
const inFlight = new Map<string, Promise<PipelineGraph[]>>()

/**
 * Build (or reuse) the graphs for *every* pipeline in `declared`.
 *
 * Every exported runnable contributes its graphs: the default (or legacy `pipeline`) export
 * first, then the remaining keys alphabetically. A plain pipeline yields one graph; a
 * `defineProcess([...])` yields one graph per process child, in declaration order. Duplicate
 * pipelines (the same instance under two export names, or process children also exported
 * directly) appear once, so the UI can offer a stable selector.
 */
export async function pipelineGraphsFor(args: {
  projectRoot: string
  declared: string
  path: string
}): Promise<PipelineGraph[]> {
  const { projectRoot, declared, path } = args
  const key = `${projectRoot}\0${declared}`
  const pipelineStat = await stat(path)
  const configMtimeMs = await stat(join(projectRoot, 'mt.json')).then(
    (value) => value.mtimeMs,
    () => 0,
  )

  const hit = cache.get(key)
  if (
    hit &&
    hit.pipelineMtimeMs === pipelineStat.mtimeMs &&
    hit.pipelineSize === pipelineStat.size &&
    hit.configMtimeMs === configMtimeMs
  ) {
    return hit.graphs
  }

  const pending = inFlight.get(key)
  if (pending) return pending

  const build = (async () => {
    try {
      // Node's ESM cache would otherwise return the previous version of an edited module.
      const cacheBust = String(pipelineStat.mtimeMs)
      const mod = await importPipelineModule(path, { cacheBust })
      const graphs: PipelineGraph[] = []
      const seen = new Set<string>()
      let firstError: unknown

      for (const exportName of runnableExportKeys(mod)) {
        try {
          // Same `cacheBust`, so loadRunnable reuses the module imported above.
          const explanation = await buildExplanation(declared, exportName, projectRoot, {
            cacheBust,
          })
          for (const pipeline of explanation.runnable.pipelines) {
            if (seen.has(pipeline.id)) continue
            seen.add(pipeline.id)
            graphs.push(buildPipelineGraph(pipeline))
          }
        } catch (error) {
          // A broken named export must not hide the runnables that do load.
          firstError ??= error
        }
      }

      if (graphs.length === 0) {
        if (firstError !== undefined) throw firstError
        throw new Error(`Pipeline '${declared}' has no steps to graph`)
      }
      cache.set(key, {
        pipelineMtimeMs: pipelineStat.mtimeMs,
        pipelineSize: pipelineStat.size,
        configMtimeMs,
        graphs,
      })
      return graphs
    } finally {
      inFlight.delete(key)
    }
  })()
  inFlight.set(key, build)
  return build
}

/** Exported pipeline/process keys: primary export first, then the rest alphabetically. */
function runnableExportKeys(mod: Record<string, unknown>): string[] {
  const primaryKey = 'default' in mod ? 'default' : 'pipeline' in mod ? 'pipeline' : undefined
  const keys = Object.keys(mod).filter((key) => isPipeline(mod[key]) || isProcess(mod[key]))
  return [
    ...(primaryKey !== undefined && keys.includes(primaryKey) ? [primaryKey] : []),
    ...keys.filter((key) => key !== primaryKey).sort(),
  ]
}

/**
 * First graph of `declared`. Kept for callers/tests that only need the leading pipeline; the
 * graph route uses {@link pipelineGraphsFor} so process pipelines are not lost.
 */
export async function pipelineGraphFor(args: {
  projectRoot: string
  declared: string
  path: string
}): Promise<PipelineGraph> {
  const graphs = await pipelineGraphsFor(args)
  const first = graphs[0]
  if (!first) throw new Error(`Pipeline '${args.declared}' has no steps to graph`)
  return first
}
