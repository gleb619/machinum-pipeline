import { isProcess } from '../process.js'
import type { Pipeline, Process } from '../types.js'

/**
 * Warn once per id shared by two or more *distinct* Pipeline objects.
 *
 * Object identity matters: reusing one Pipeline instance in several places (a common
 * ladder pattern) is fine — the same object simply gets explained twice. Only separate
 * declarations that end up with the same id make `resume`/`inspect` ambiguous.
 */
export function duplicatePipelineIdWarnings(runnable: Pipeline | Process): string[] {
  const roots = isProcess(runnable) ? runnable.pipelines : [runnable]
  const byId = new Map<string, Pipeline[]>()
  const seen = new Set<Pipeline>()

  const visit = (pipeline: Pipeline): void => {
    if (seen.has(pipeline)) return
    seen.add(pipeline)
    const sameId = byId.get(pipeline.id) ?? []
    sameId.push(pipeline)
    byId.set(pipeline.id, sameId)
    for (const step of pipeline.steps ?? []) {
      const child = step.config.pipeline as Pipeline | undefined
      if (child) visit(child)
      const branches = step.config.pipelines as Pipeline[] | undefined
      if (Array.isArray(branches)) for (const branch of branches) visit(branch)
    }
  }
  for (const pipeline of roots) visit(pipeline)

  return [...byId.entries()]
    .filter(([, pipelines]) => pipelines.length > 1)
    .map(
      ([id, pipelines]) =>
        `${pipelines.length} distinct pipelines share id '${id}' (often because bare definePipeline() defaults to the file name); mt resume/inspect identify a run by pipeline id — give them explicit unique ids`,
    )
}
