/**
 * Agent layer types (T391).
 *
 * The runtime contract is shared with the webui `/api/agent/*` routes and the
 * future `mt agent` command. Pi itself stays optional: everything below is a
 * structural interface, so the agent layer loads and type-checks without
 * `@mariozechner/*` installed and tests can inject a fake session.
 */

/** `assist` = project helper with Pi's built-in tools; `book` = book pipeline operator, mt tools only. */
export type AgentMode = 'assist' | 'book'

/** Events delivered to one turn's listener, in order. */
export type AgentEvent =
  | { type: 'agent_start' }
  | { type: 'text_delta'; text: string }
  | { type: 'tool_start'; id: string; name: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; output: string }
  | { type: 'agent_end'; error?: string }

export interface AgentRuntime {
  /** Run one user turn; resolves when Pi reports `agent_end`. */
  prompt(text: string, onEvent: (event: AgentEvent) => void): Promise<void>
  abort(): void
  dispose(): void
}

export interface AgentRuntimeOptions {
  /** Project root the tools operate on. */
  cwd: string
  mode: AgentMode
  /** Vault entry holding the endpoint; defaults to `MT_AGENT_VAULT` or `agent`. */
  vaultName?: string
  /** Model override; defaults to `MT_AGENT_MODEL`, the entry default, or the provider default. */
  model?: string
}

/** Plain model object handed to Pi (`Model<'openai-completions'>`-shaped). */
export interface PiAgentModel {
  id: string
  name: string
  api: 'openai-completions' | 'anthropic-messages'
  provider: string
  baseUrl: string
  reasoning: boolean
  input: ['text']
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number }
  contextWindow: number
  maxTokens: number
}

/** Resolved endpoint and credentials for one runtime. Never logged or serialized. */
export interface ResolvedAgentConfig {
  vaultName: string
  provider: string
  baseUrl: string
  model: PiAgentModel
  apiKey?: string
  /** True when no key was configured and a placeholder must be registered with Pi. */
  dummyApiKey: boolean
}

export interface AgentConfigOptions {
  cwd: string
  vaultName?: string
  model?: string
  env?: Record<string, string | undefined>
}

/** One tool-call argument object; values were already schema-checked by Pi. */
export type AgentToolArgs = Record<string, unknown>

/** Project context passed to every mt tool. */
export interface AgentToolContext {
  cwd: string
  mode: AgentMode
  signal?: AbortSignal
}

export interface PiToolResult {
  content: Array<{ type: 'text'; text: string }>
  details?: unknown
}

/** Pi tool definition (`defineTool` argument) built with TypeBox parameters. */
export interface PiToolSpec {
  name: string
  label: string
  description: string
  parameters: unknown
  execute: (
    toolCallId: string,
    params: Record<string, unknown>,
    signal: AbortSignal | undefined,
    onUpdate: unknown,
    ctx: unknown,
  ) => Promise<PiToolResult>
}

/** Minimal TypeBox builder surface used by the agent tools. */
export interface PiTypeBuilder {
  Object(properties: Record<string, unknown>): unknown
  Optional(schema: unknown): unknown
  String(options?: unknown): unknown
  Boolean(options?: unknown): unknown
  Number(options?: unknown): unknown
  Array(items: unknown, options?: unknown): unknown
}

/** One Pi session event; only `type` is guaranteed, payloads are read defensively. */
export type PiSessionEvent = { type: string } & Record<string, unknown>

export interface PiSession {
  prompt(text: string): Promise<void>
  subscribe(listener: (event: PiSessionEvent) => void): () => void
  abort?(): void
  dispose?(): void
}

export interface PiAuthStorage {
  setRuntimeApiKey(provider: string, apiKey: string): void
}

/** The subset of `@mariozechner/pi-coding-agent` the agent layer uses. */
export interface PiCodingAgentModule {
  createAgentSession(options: Record<string, unknown>): Promise<{ session: PiSession }>
  defineTool(spec: PiToolSpec): unknown
  AuthStorage: { inMemory(): PiAuthStorage }
  SessionManager: { inMemory(): unknown }
}

/** The subset of `@mariozechner/pi-ai` the agent layer uses. */
export interface PiAiModule {
  Type: PiTypeBuilder
}

export interface PiModules {
  agent: PiCodingAgentModule
  ai: PiAiModule
}

/** Test seams: inject a fake Pi module and/or a canned config. */
export interface AgentRuntimeDeps {
  loadPi?: () => Promise<PiModules>
  resolveConfig?: (options: AgentRuntimeOptions) => Promise<ResolvedAgentConfig>
  env?: Record<string, string | undefined>
  tmpRoot?: string
}
