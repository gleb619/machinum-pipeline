import { TOOLS } from './registry.js'
import type { InitializeResult, ToolCallResult, ToolDefinition } from './types.js'
import { errorResult, resolveProjectRoot } from './util.js'

export function handleInitialize(): InitializeResult {
  return {
    protocolVersion: '2024-11-05',
    capabilities: {
      tools: { listChanged: false },
      resources: { listChanged: false },
    },
    serverInfo: {
      name: 'mt-mcp',
      version: '0.1.0',
    },
  }
}

export function handleToolsList(): { tools: ToolDefinition[] } {
  return { tools: Object.values(TOOLS).map((entry) => entry.definition) }
}

/**
 * Dispatch a `tools/call` request to the tool named in `params`.
 *
 * `projectRoot` bounds every filesystem access; it defaults to `MT_PROJECT_ROOT`
 * and then to the current working directory.
 */
export async function handleToolsCall(
  params: { name: string; arguments?: Record<string, unknown> },
  projectRoot?: string,
): Promise<ToolCallResult> {
  const request = params as { name?: unknown; arguments?: unknown } | undefined
  const name = typeof request?.name === 'string' ? request.name : ''
  // Own-property lookup only: a name like 'constructor' must not reach Object.prototype.
  const entry = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined
  if (!entry) {
    const known = Object.keys(TOOLS).join(', ')
    return errorResult(`Tool not found: ${name || '(no name given)'}. Known tools: ${known}`)
  }

  const args = request?.arguments
  if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) {
    return errorResult(`Invalid arguments for tool '${name}': expected a JSON object`)
  }

  try {
    const data = await entry.handler(
      (args ?? {}) as Record<string, unknown>,
      resolveProjectRoot(projectRoot),
    )
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] }
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error))
  }
}
