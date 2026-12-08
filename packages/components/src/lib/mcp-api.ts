/**
 * Client shapes for `GET /api/mcp` (T381).
 *
 * Mirrors the static MCP surface the backend lists from `@mt/mcp`. The screen renders this
 * without invoking a handler: no run starts and no resource is read.
 */

export interface McpTransport {
  kind: 'stdio'
  command: string
  description: string
  default: boolean
}

export interface McpMethod {
  method: string
  description: string
}

export interface McpToolArg {
  name: string
  type: string
  required: boolean
  description: string
}

export interface McpTool {
  name: string
  description: string
  args: McpToolArg[]
}

export interface McpResource {
  uri: string
  name: string
  description: string
  mimeType: string
}

export interface McpPrompt {
  name: string
  description: string
}

export interface McpSurface {
  schemaVersion: 1
  server: { name: string; version: string; protocolVersion: string }
  transports: McpTransport[]
  capabilities: { tools: boolean; resources: boolean; prompts: boolean }
  methods: McpMethod[]
  tools: McpTool[]
  resources: McpResource[]
  prompts: McpPrompt[]
  client: { path: string; config: string }
  /** True when a client config file registers a server that launches `mt mcp`. */
  configured: boolean
  configFiles: string[]
  /** Problems found while reading the config files: invalid JSON or an unreadable file. */
  configWarnings: string[]
}

export async function fetchMcpSurface(): Promise<McpSurface> {
  const res = await fetch('/api/mcp')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as McpSurface
}
