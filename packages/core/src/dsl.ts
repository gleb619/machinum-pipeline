/**
 * Pipeline DSL: `definePipeline()` / `pipe()` builders, nested-pipeline guards, batch URI
 * parsing, `defineProcess()`, waypoint wrappers and tool/source/target helpers.
 *
 * Implementation lives in `./dsl/`; this module keeps the historical import path and
 * export surface.
 */
export { DEFAULT_BATCH_SIZE } from './constants.js'
export { parseBatchUri } from './dsl/batch.js'
export { derivePipelineId } from './dsl/pipeline-utils.js'
export { PipelineBuilder, definePipeline, pipe } from './dsl/builder.js'
export { LOG_TEXT_MAX_LENGTH, type LogLevel, truncateText } from './dsl/log-render.js'
export {
  type ProcessInstall,
  ProcessBuilder,
  defineProcess,
} from './dsl/process.js'
export { isPipeline } from './dsl/pipeline-utils.js'
export {
  type ToolFn,
  chain,
  defineComposableTool,
  defineSource,
  defineTarget,
  defineTool,
  source,
  target,
} from './dsl/tools.js'
export { defineWaypoint } from './dsl/waypoint.js'
