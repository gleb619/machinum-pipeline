import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { buildExplanation, buildPipelineGraph } from '@mt/core'
import type { PipelineGraph } from '@mt/core'

interface CacheEntry {
  pipelineMtimeMs: number
  pipelineSize: number
  configMtimeMs: number
  graph: PipelineGraph
}

/**
 * One in-process graph per declared pipeline, invalidated when the pipeline file or `mt.json`
 * changes (`mtimeMs` + size). The cache is per server process: Nitro dev and `mt serve` each have
 * their own and there is no cross-process invalidation.
 */
const cache = new Map<string, CacheEntry>()
/** In-flight builds, so two simultaneous requests import the module once. */
const inFlight = new Map<string, Promise<PipelineGraph>>()

/** Build (or reuse) the graph of the first pipeline declared in `declared`. */
export async function pipelineGraphFor(args: {
  projectRoot: string
  declared: string
  path: string
}): Promise<PipelineGraph> {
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
    return hit.graph
  }

  const pending = inFlight.get(key)
  if (pending) return pending

  const build = (async () => {
    try {
      // Node's ESM cache would otherwise return the previous version of an edited module.
      const explanation = await buildExplanation(declared, undefined, projectRoot, {
        cacheBust: String(pipelineStat.mtimeMs),
      })
      const first = explanation.runnable.pipelines[0]
      if (!first) throw new Error(`Pipeline '${declared}' has no steps to graph`)
      const graph = buildPipelineGraph(first)
      cache.set(key, {
        pipelineMtimeMs: pipelineStat.mtimeMs,
        pipelineSize: pipelineStat.size,
        configMtimeMs,
        graph,
      })
      return graph
    } finally {
      inFlight.delete(key)
    }
  })()
  inFlight.set(key, build)
  return build
}
