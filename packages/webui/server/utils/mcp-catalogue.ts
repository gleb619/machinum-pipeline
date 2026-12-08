import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MT_COMMAND_BASENAMES } from '../constants.js'

/**
 * Static MCP surface behind `GET /api/mcp` (T381).
 *
 * `@mt/mcp` is the source of truth, but the webui backend may not import it (import layers:
 * webui -> core/plugins only). This table mirrors the descriptors `tools/list`, the resource
 * URI shapes `resources/list` emits and the methods `server.ts` dispatches. The surface is
 * listed, never invoked: no handler runs while the screen renders.
 *
 * `tests/api/mcp.test.ts` compares the tool rows with `handleToolsList()` from the MCP package
 * and the resource prefixes with the handler source, so the mirror cannot drift silently.
 */

export type McpTransportKind = 'stdio'

export interface McpTransport {
  kind: McpTransportKind
  /** Invocation that starts the server. */
  command: string
  description: string
  /** True when the host should use this transport unless configured otherwise. */
  default: boolean
}

export interface McpMethod {
  method: string
  description: string
}

export interface McpToolArg {
  name: string
  /** JSON-schema type of the argument. */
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
  /** URI template the handler accepts; `<…>` marks the project-relative or run id slot. */
  uri: string
  name: string
  description: string
  mimeType: string
}

export interface McpPrompt {
  name: string
  description: string
}

export interface McpClientConfig {
  /** File the snippet belongs in. */
  path: string
  /** Pretty-printed `claude_desktop_config.json` content. */
  config: string
}

export interface McpSurface {
  schemaVersion: 1
  server: {
    name: string
    version: string
    protocolVersion: string
  }
  transports: McpTransport[]
  capabilities: {
    tools: boolean
    resources: boolean
    prompts: boolean
  }
  methods: McpMethod[]
  tools: McpTool[]
  resources: McpResource[]
  prompts: McpPrompt[]
  client: McpClientConfig
  /** True when one of `MCP_CONFIG_FILES` registers a server that launches `mt mcp`. */
  configured: boolean
  /** Config files that register the machinum-pipeline server; empty in the disabled state. */
  configFiles: string[]
  /** Problems found while reading the config files: invalid JSON or an unreadable file. */
  configWarnings: string[]
}

/**
 * Project-scope MCP client config files. A host launches `mt mcp` from its own config, so the
 * screen treats the project as configured only when one of these files registers that server.
 */
export const MCP_CONFIG_FILES = ['.mcp.json', '.vscode/mcp.json', '.cursor/mcp.json'] as const

export const MCP_TRANSPORTS: readonly McpTransport[] = [
  {
    kind: 'stdio',
    command: 'mt mcp',
    description:
      'Line-delimited JSON-RPC on stdin/stdout. The host launches the server as a subprocess.',
    default: true,
  },
]

export const MCP_METHODS: readonly McpMethod[] = [
  { method: 'initialize', description: 'Handshake; returns serverInfo and the capabilities.' },
  { method: 'ping', description: 'Liveness check with an empty result.' },
  { method: 'tools/list', description: 'Descriptors from the single tool registry.' },
  {
    method: 'tools/call',
    description: 'Dispatch one tool. A failed call is an isError result, never a JSON-RPC error.',
  },
  {
    method: 'resources/list',
    description: 'Pipeline and run resources of the served project.',
  },
  { method: 'resources/read', description: 'Read one resource by URI.' },
]

function arg(name: string, type: string, required: boolean, description: string): McpToolArg {
  return { name, type, required, description }
}

export const MCP_TOOLS: readonly McpTool[] = [
  {
    name: 'pipelines.list',
    description: 'List the pipelines declared in the project mt.json.',
    args: [],
  },
  {
    name: 'pipelines.run',
    description: 'Start a pipeline run in the background and return its run id.',
    args: [
      arg('file', 'string', true, 'Pipeline file path, relative to the project root'),
      arg('args', 'object', false, 'Optional arguments handed to a pipeline factory export'),
    ],
  },
  {
    name: 'runs.list',
    description: 'List the runs recorded under .mt/runs with their status.',
    args: [],
  },
  {
    name: 'runs.inspect',
    description: 'Return the full checkpoint tree and metadata of a run.',
    args: [arg('runId', 'string', true, 'Id of the run to inspect')],
  },
  {
    name: 'tools.invoke',
    description: 'Invoke a processing tool directly with a partial Exchange envelope.',
    args: [
      arg('toolName', 'string', true, 'Name of the tool to invoke'),
      arg(
        'envelope',
        'object',
        true,
        'Partial Exchange — item is required; id, meta and variables are optional',
      ),
    ],
  },
  {
    name: 'book.read',
    description:
      'Read an assembled book (frontmatter + chapter index) from the project, optionally with its markdown.',
    args: [
      arg('path', 'string', true, 'Book directory (or book.md) relative to the project root'),
      arg('content', 'boolean', false, 'Include the assembled book markdown in the response'),
    ],
  },
  {
    name: 'chapter.read',
    description: 'Read one chapter ({ num, title, body }) of a project book.',
    args: [
      arg('path', 'string', true, 'Book directory (or book.md) relative to the project root'),
      arg('num', 'number', true, 'Chapter number to read'),
      arg('lang', 'string', false, 'Language folder to disambiguate a repeated chapter number'),
    ],
  },
  {
    name: 'agent_init',
    description:
      'Initialize the mt agent session for this project (book mode by default) and return its status.',
    args: [
      arg('mode', 'string', false, "Agent mode: 'book' (default, mt tools only) or 'assist'"),
      arg('model', 'string', false, 'Model override (default: the vault entry model)'),
    ],
  },
  {
    name: 'agent_prompt',
    description:
      'Run one agent turn over the project and return the assistant text plus the tool-call trace.',
    args: [arg('prompt', 'string', true, 'Prompt text for the turn')],
  },
]

export const MCP_RESOURCES: readonly McpResource[] = [
  {
    uri: 'mt://pipeline/<path>',
    name: 'pipeline',
    description: 'Pipeline module source of the served project.',
    mimeType: 'text/plain',
  },
  {
    uri: 'mt://run/<runId>',
    name: 'run',
    description: 'Persisted state.json of one run.',
    mimeType: 'application/json',
  },
  {
    uri: 'mt://book/<path>',
    name: 'book',
    description: 'Book frontmatter and chapter index.',
    mimeType: 'application/json',
  },
  {
    uri: 'mt://chapter/<path>?num=<n>[&lang=<code>]',
    name: 'chapter',
    description: 'One chapter of a project book.',
    mimeType: 'application/json',
  },
]

/** The server advertises no prompts capability yet; the table stays empty until it does. */
export const MCP_PROMPTS: readonly McpPrompt[] = []

export const MCP_SERVER = {
  name: 'mt-mcp',
  version: '0.1.0',
  protocolVersion: '2024-11-05',
} as const

function clientConfig(projectRoot: string): McpClientConfig {
  return {
    path: 'claude_desktop_config.json',
    config: `${JSON.stringify(
      {
        mcpServers: {
          'machinum-pipeline': {
            command: 'mt',
            args: ['mcp'],
            env: { MT_PROJECT_ROOT: projectRoot },
          },
        },
      },
      null,
      2,
    )}\n`,
  }
}

interface McpConfigRead {
  /** Names of the `mcpServers` entries that launch this server. */
  servers: string[]
  /** Set when the file cannot be read or parsed; the message never echoes file contents. */
  error?: string
}

function configEntries(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const servers = (value as { mcpServers?: unknown }).mcpServers
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) return {}
  return servers as Record<string, unknown>
}

function launchesMtMcp(entry: unknown): boolean {
  if (typeof entry !== 'object' || entry === null) return false
  const { command, args } = entry as { command?: unknown; args?: unknown }
  if (typeof command !== 'string') return false
  if (!MT_COMMAND_BASENAMES.has(command.split(/[/\\]/).pop() ?? command)) return false
  return Array.isArray(args) && args.includes('mcp')
}

function readConfigFile(projectRoot: string, file: string): McpConfigRead {
  const path = join(projectRoot, file)
  if (!existsSync(path)) return { servers: [] }

  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return { servers: [], error: `${file}: unreadable` }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { servers: [], error: `${file}: invalid JSON` }
  }

  const servers = Object.entries(configEntries(parsed))
    .filter(([, entry]) => launchesMtMcp(entry))
    .map(([name]) => name)
  return { servers }
}

function configuredFiles(projectRoot: string): { files: string[]; warnings: string[] } {
  const files: string[] = []
  const warnings: string[] = []
  for (const file of MCP_CONFIG_FILES) {
    const { servers, error } = readConfigFile(projectRoot, file)
    if (error) warnings.push(error)
    if (servers.length > 0) files.push(file)
  }
  return { files, warnings }
}

/**
 * The whole advertised surface plus the project's MCP client configuration state.
 *
 * Reading the project is limited to the three config files: each is parsed and checked for a
 * server that launches `mt mcp`. No tool or resource handler runs, so opening the screen never
 * starts a run, reads a secret or imports a pipeline.
 */
export function buildMcpSurface(projectRoot: string): McpSurface {
  const { files: configFiles, warnings: configWarnings } = configuredFiles(projectRoot)
  return {
    schemaVersion: 1,
    server: { ...MCP_SERVER },
    transports: [...MCP_TRANSPORTS],
    capabilities: { tools: true, resources: true, prompts: false },
    methods: [...MCP_METHODS],
    tools: [...MCP_TOOLS],
    resources: [...MCP_RESOURCES],
    prompts: [...MCP_PROMPTS],
    client: clientConfig(projectRoot),
    configured: configFiles.length > 0,
    configFiles,
    configWarnings,
  }
}
