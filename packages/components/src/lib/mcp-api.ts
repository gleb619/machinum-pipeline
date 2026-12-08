/**
 * Client shapes for `GET /api/mcp` (T381).
 *
 * Mirrors the static MCP surface the backend lists from `@mt/mcp`. The screen renders this
 * without invoking a handler: no run starts and no resource is read.
 */

import { apiFetch } from './api'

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

export const MCP_SURFACE_TIMEOUT_MS = 10_000

export const MCP_SURFACE_TIMEOUT_MESSAGE = 'The MCP surface did not answer within 10 s'

export const MCP_SCHEMA_VERSION = 1

export async function fetchMcpSurface(): Promise<McpSurface> {
  let res: Response
  try {
    res = await apiFetch('/api/mcp', { signal: AbortSignal.timeout(MCP_SURFACE_TIMEOUT_MS) })
  } catch (failure) {
    if (failure instanceof Error && failure.name === 'TimeoutError') {
      throw new Error(MCP_SURFACE_TIMEOUT_MESSAGE)
    }
    throw failure
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const surface = (await res.json()) as McpSurface
  if (surface.schemaVersion !== MCP_SCHEMA_VERSION) {
    throw new Error(`Unsupported MCP schema version: ${String(surface.schemaVersion)}`)
  }
  return surface
}
