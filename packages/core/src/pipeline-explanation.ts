/**
 * The explanation model behind `mt explain` and the webui graph route.
 *
 * Implementation lives in `./pipeline-explanation/`; this module keeps the
 * historical import path and export surface.
 */
export { type BuildExplanationOptions, buildExplanation } from './pipeline-explanation/build.js'
export type { ExplainContext } from './pipeline-explanation/steps.js'
export { createExplainContext } from './pipeline-explanation/steps.js'
export type {
  ExplainedPipeline,
  ExplainedRunnable,
  ExplainedRuntime,
  ExplainedStep,
  PipelineExplanation,
} from './pipeline-explanation/types.js'
