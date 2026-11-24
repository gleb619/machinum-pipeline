/**
 * MCP method handlers. Implementation lives in `./handlers/`; this module keeps
 * the historical import path and export surface.
 */
export { handleInitialize, handleToolsCall, handleToolsList } from './handlers/lifecycle.js'
export { activeRuns } from './handlers/pipelines.js'
export { handleResourcesList, handleResourcesRead } from './handlers/resources.js'
export type {
  PipelineInfo,
  RunInfo,
  ToolDefinition,
  ToolInputSchema,
  ToolSchemaProperty,
} from './handlers/types.js'
