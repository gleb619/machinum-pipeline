/**
 * Agent layer (T391): headless Pi sessions over machinum-pipeline projects.
 *
 * Pi itself is optional and imported lazily by `createAgentRuntime`; importing
 * this module never loads `@mariozechner/*`.
 */
export { AgentConfigError, DEFAULT_AGENT_VAULT, resolveAgentConfig } from './config.js'
export { MT_AGENT_TOOL_NAMES, createAgentTools, runAgentTool } from './tools.js'
export type { MtAgentToolName } from './tools.js'
export { agentToolNames, buildSystemPrompt } from './prompt.js'
export { createAgentRuntime, loadPiModules } from './session.js'
export type {
  AgentConfigOptions,
  AgentEvent,
  AgentMode,
  AgentRuntime,
  AgentRuntimeDeps,
  AgentRuntimeOptions,
  AgentToolArgs,
  AgentToolContext,
  PiAgentModel,
  PiAiModule,
  PiAuthStorage,
  PiCodingAgentModule,
  PiModules,
  PiSession,
  PiSessionEvent,
  PiToolResult,
  PiToolSpec,
  PiTypeBuilder,
  ResolvedAgentConfig,
} from './types.js'
