import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type {
  Exchange,
  ExchangeInput,
  Logger,
  Pipeline,
  RunContext,
  Tool,
  ToolContext,
} from '@mt/core'
import {
  discoverPipelines,
  formatLogLine,
  importPipelineModule,
  loadGlobalContext,
  toExchange,
} from '@mt/core'
import { BUILTIN_TOOLS_PACKAGE } from '../constants.js'
import type { ToolMatch, ToolResolution } from './types.js'
import { errorMessage, isPipeline, isTool, toolsOf } from './util.js'

/**
 * Optional built-in tool package. The specifier lives in a constant because
 * `@mt/mcp` does not depend on `@mt/tools` — the import is resolved at runtime
 * and skipped when the package is not installed.
 */

/** Scan the tool steps of every pipeline declared in `mt.json`. */
async function findDeclaredTools(
  projectRoot: string,
  name: string,
): Promise<{ matches: ToolMatch[]; names: Set<string> }> {
  const matches: ToolMatch[] = []
  const names = new Set<string>()
  for (const pipeline of await discoverPipelines(projectRoot)) {
    const mod = await importPipelineModule(pipeline.path)
    for (const value of Object.values(mod)) {
      if (!isPipeline(value)) continue
      for (const tool of toolsOf(value)) {
        names.add(tool.name)
        if (tool.name === name) {
          matches.push({ tool, pipelineId: value.id, pipelinePath: pipeline.path })
        }
      }
    }
  }
  return { matches, names }
}

/** Load the optional built-in tools; a missing package is a note, never a crash. */
async function importBuiltinTools(): Promise<{
  tools: Tool<unknown, unknown>[]
  note?: string
}> {
  try {
    const module = (await import(BUILTIN_TOOLS_PACKAGE)) as Record<string, unknown>
    const seen = new Set<unknown>()
    const tools: Tool<unknown, unknown>[] = []
    for (const value of Object.values(module)) {
      if (!isTool(value) || seen.has(value)) continue
      seen.add(value)
      tools.push(value)
    }
    return { tools }
  } catch (error) {
    return {
      tools: [],
      note: `built-in tools from @mt/tools are unavailable (${errorMessage(error)})`,
    }
  }
}

/**
 * Resolve a tool name: first the tool steps of pipelines declared in `mt.json`,
 * then the optional built-in `@mt/tools` exports. A name used by more than one
 * declared pipeline is ambiguous and rejected.
 */
async function resolveTool(projectRoot: string, name: string): Promise<ToolResolution> {
  const { matches, names } = await findDeclaredTools(projectRoot, name)
  if (matches.length > 1) {
    const sources = matches.map(
      (match) => `${match.pipelineId} (${match.pipelinePath ?? 'unknown path'})`,
    )
    throw new Error(
      `Tool '${name}' is ambiguous — used by multiple pipelines: ${sources.join(', ')}. Restrict the search to one pipeline by giving the tool a unique name, or invoke the owning pipeline with pipelines.run.`,
    )
  }
  if (matches[0]) return { match: matches[0], available: [...names].sort() }

  const builtin = await importBuiltinTools()
  for (const tool of builtin.tools) names.add(tool.name)
  const builtinMatch = builtin.tools.find((tool) => tool.name === name)
  return {
    match: builtinMatch ? { tool: builtinMatch, pipelineId: builtinMatch.name } : undefined,
    available: [...names].sort(),
    builtinNote: builtin.note,
  }
}

/** Normalize the `envelope` argument; `item` is required, the rest is optional. */
function readEnvelope(value: unknown): Exchange<unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error("Invalid arguments for 'tools.invoke': 'envelope' must be an object")
  }
  const record = value as Record<string, unknown>
  if (!Object.hasOwn(record, 'item') || record.item === undefined) {
    throw new Error("Invalid arguments for 'tools.invoke': 'envelope.item' is required")
  }
  if (record.id !== undefined && typeof record.id !== 'string') {
    throw new Error("Invalid arguments for 'tools.invoke': 'envelope.id' must be a string")
  }
  const meta = record.meta
  if (meta !== undefined && (typeof meta !== 'object' || meta === null || Array.isArray(meta))) {
    throw new Error("Invalid arguments for 'tools.invoke': 'envelope.meta' must be an object")
  }
  if (record.variables !== undefined && !Array.isArray(record.variables)) {
    throw new Error("Invalid arguments for 'tools.invoke': 'envelope.variables' must be an array")
  }
  return toExchange(record as unknown as ExchangeInput<unknown>)
}

/** Invoke a processing tool directly, outside a pipeline run. */
export async function invokeTool(
  args: Record<string, unknown>,
  projectRoot: string,
): Promise<Exchange<unknown>> {
  const toolName = args.toolName
  if (typeof toolName !== 'string' || toolName.trim() === '') {
    throw new Error("Invalid arguments for 'tools.invoke': 'toolName' must be a non-empty string")
  }
  const envelope = readEnvelope(args.envelope)
  const resolution = await resolveTool(projectRoot, toolName)
  if (!resolution.match) throw new Error(unknownToolMessage(toolName, resolution))
  return invokeResolvedTool(resolution.match, envelope, projectRoot)
}

/** Run one tool with the minimal standalone context used by `mt tool`. */
async function invokeResolvedTool(
  match: ToolMatch,
  envelope: Exchange<unknown>,
  projectRoot: string,
): Promise<Exchange<unknown>> {
  const globalContext = await loadGlobalContext(projectRoot)
  const runId = `mcp-${randomUUID()}`
  // MCP stdio reserves stdout for JSON-RPC: every log line goes to stderr.
  const logger: Logger = {
    info: (message, meta) => console.error(formatLogLine('info', message, meta)),
    warn: (message, meta) => console.error(formatLogLine('warn', message, meta)),
    error: (message, meta) => console.error(formatLogLine('error', message, meta)),
    debug: (message, meta) => {
      if (process.env.MT_DEBUG) console.error(formatLogLine('debug', message, meta))
    },
  }
  const runContext: RunContext = {
    runId,
    pipelineId: match.pipelineId,
    startedAt: new Date().toISOString(),
    global: globalContext,
    checkpoint: { stepId: 'standalone', depth: 0, path: ['standalone'] },
    logger,
    artifactsDir: join(projectRoot, '.mt', 'runs', runId, 'artifacts'),
  }
  const toolContext: ToolContext = {
    run: runContext,
    step: {
      stepId: `standalone/${match.tool.name}`,
      name: match.tool.name,
      type: 'tool',
      index: 0,
    },
  }

  try {
    return await match.tool.invoke(envelope, toolContext)
  } catch (error) {
    throw new Error(`Tool '${match.tool.name}' failed: ${errorMessage(error)}`)
  }
}

/** Message for a tool name that resolved neither in a pipeline nor in @mt/tools. */
function unknownToolMessage(name: string, resolution: ToolResolution): string {
  const lines = [`Unknown tool: ${name}`]
  if (resolution.available.length > 0) {
    lines.push(`Available tools: ${resolution.available.join(', ')}`)
  } else {
    lines.push(
      'No tools found in the declared pipelines (see mt.json pipelines[]) or in @mt/tools.',
    )
  }
  if (resolution.builtinNote) lines.push(`Note: ${resolution.builtinNote}`)
  return lines.join('\n')
}
