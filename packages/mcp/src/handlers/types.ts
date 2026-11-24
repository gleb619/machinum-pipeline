import type { Tool } from '@mt/core'

export interface InitializeResult {
  protocolVersion: '2024-11-05'
  capabilities: {
    tools: { listChanged: false }
    resources: { listChanged: false }
  }
  serverInfo: {
    name: 'mt-mcp'
    version: '0.1.0'
  }
}

export interface ToolCallResult {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}

export interface ResourceItem {
  uri: string
  name: string
  description: string
  mimeType?: string
}

export interface ResourceReadResult {
  contents: Array<{
    uri: string
    mimeType: string
    text: string
  }>
}

/** A single JSON-schema property of a tool input schema. */
export interface ToolSchemaProperty {
  type: string
  description?: string
  items?: { type: string }
  additionalProperties?: boolean
}

/** JSON schema of a tool's arguments — always an object schema. */
export interface ToolInputSchema {
  type: 'object'
  properties: Record<string, ToolSchemaProperty>
  required?: string[]
  additionalProperties?: boolean
}

/** An MCP tool descriptor, as returned by `tools/list`. */
export interface ToolDefinition {
  name: string
  description: string
  inputSchema: ToolInputSchema
}

/** A pipeline discovered in the project — `file` is what `pipelines.run` accepts. */
export interface PipelineInfo {
  /** Pipeline path relative to the project root. */
  file: string
  /** The path exactly as declared in `mt.json`. */
  declared: string
  /** Absolute path of the pipeline module. */
  path: string
}

/** A run summary, as returned by `runs.list`. */
export interface RunInfo {
  runId: string
  status: string
  startedAt?: string
  updatedAt?: string
  pipelineId?: string
}

/** A tool implementation: its descriptor plus the handler behind it. */
export interface ToolEntry {
  definition: ToolDefinition
  handler: (args: Record<string, unknown>, projectRoot: string) => Promise<unknown>
}

/** A tool resolved from a declared pipeline or from the optional `@mt/tools` package. */
export interface ToolMatch {
  tool: Tool<unknown, unknown>
  pipelineId: string
  pipelinePath?: string
}

/** Result of resolving a tool name; the miss case carries the hint data. */
export interface ToolResolution {
  match?: ToolMatch
  available: string[]
  builtinNote?: string
}
