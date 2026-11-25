import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { buildExplanation, buildPipelineGraph } from '@mt/core'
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
 * A plain pipeline yields one graph; a `defineProcess([...])` yields one graph per process child,
 * in declaration order, so the UI can offer a selector instead of silently showing only the
 * first pipeline.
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
      const explanation = await buildExplanation(declared, undefined, projectRoot, {
        cacheBust: String(pipelineStat.mtimeMs),
      })
      const pipelines = explanation.runnable.pipelines
      if (pipelines.length === 0) {
        throw new Error(`Pipeline '${declared}' has no steps to graph`)
      }
      const graphs = pipelines.map((pipeline) => buildPipelineGraph(pipeline))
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
