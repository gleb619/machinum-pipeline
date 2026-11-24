import type { Pipeline } from '../types.js'
import { isPipeline } from './pipeline-utils.js'

/**
 * Definition-time guard shared by `.fork()`/`.forkSync()` branches and split-form
 * `.subflow('<source>', pipeline)` children: the child must be a real pipeline and must
 * not declare its own source — it receives envelopes from the parent stream.
 */
export function assertNestedPipeline(
  op: string,
  role: string,
  pipeline: unknown,
): asserts pipeline is Pipeline {
  if (!isPipeline(pipeline)) {
    throw new TypeError(`${op}: ${role} must be an object with a string id and a steps array`)
  }
  if (pipeline.steps.some((step) => step.type === 'source')) {
    throw new TypeError(
      `${op}: ${role} pipeline '${pipeline.id}' must not declare its own source (.from()) — it receives envelopes from the parent stream`,
    )
  }
}

/**
 * Validate `.fork()`/`.forkSync()` branches: at least one pipeline, each passing the
 * shared nested-pipeline guard (no own source).
 */
export function assertForkBranches(op: string, pipelines: readonly Pipeline[]): void {
  if (pipelines.length === 0) {
    throw new TypeError(`${op}: at least one branch pipeline is required`)
  }
  for (const [index, branch] of pipelines.entries()) {
    assertNestedPipeline(op, `branches[${index}]`, branch)
  }
}
