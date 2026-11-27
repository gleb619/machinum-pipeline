import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import {
  discoverPipelines,
  formatLogLine,
  loadGlobalContext,
  toExchange,
  toPersisted,
  variable,
} from '@mt/core'
import type { Exchange, ExchangeInput, Logger, RunContext, ToolContext, Variable } from '@mt/core'
import { createError, defineEventHandler, readBody } from 'h3'
import { findToolStep } from '../../../utils/find-tool.js'
import { PathOutsideRootError, resolveInsideRoot } from '../../../utils/resolve-inside-root.js'
import { serveRootOf } from '../../../utils/sync-root.js'

/**
 * `POST /api/tools/run` — the graph drawer's tool-node "Run".
 *
 * Invokes one tool standalone, through the same code path as `mt tool`: no Runner, no source, no
 * target, one `standalone` checkpoint and a `tool-<uuid>` run id. The tool is looked up in the
 * tool steps of the declared pipeline module (optionally narrowed to one exported pipeline), so
 * the graph never has to resolve a tool instance client-side.
 *
 * Body: `{ declared, pipelineName?, toolName, input }`. `input` is a JSON exchange envelope
 * (`{ item, meta?, variables? }`), matching the stdin contract of `mt tool`.
 *
 * Response: `{ id, toolName, pipelineId, toolVersion, output, durationMs, inputBytes, outputBytes,
 * logCount, logs }` where `output` is the persisted exchange projection (`toPersisted`: ids +
 * non-ephemeral variables, no `meta`), `inputBytes`/`outputBytes` are the UTF-8 length of the
 * JSON-encoded exchange in and the persisted projection out, and `logs` are the formatted log
 * lines the tool emitted while running.
 */
interface RunToolBody {
  declared?: unknown
  pipelineName?: unknown
  toolName?: unknown
  input?: unknown
}

export default defineEventHandler(async (event) => {
  const body = await readBody<RunToolBody>(event)
  const declared = requireField(body?.declared, 'declared')
  const toolName = requireField(body?.toolName, 'toolName')
  const pipelineName =
    body?.pipelineName === undefined || body.pipelineName === null
      ? undefined
      : requireField(body.pipelineName, 'pipelineName')
  const input = requireInput(body?.input)

  const projectRoot = serveRootOf(event)

  let resolvedPath: string
  try {
    resolvedPath = resolveInsideRoot(projectRoot, declared)
  } catch (error) {
    if (error instanceof PathOutsideRootError) {
      throw createError({ statusCode: 400, statusMessage: 'Pipeline path outside project' })
    }
    throw error
  }

  const discovered = await discoverPipelines(projectRoot)
  const declaredEntry = discovered.find((entry) => resolve(entry.path) === resolvedPath)
  if (!declaredEntry) {
    throw createError({ statusCode: 404, statusMessage: `Pipeline not declared: ${declared}` })
  }

  let match: Awaited<ReturnType<typeof findToolStep>>
  try {
    match = await findToolStep(resolvedPath, toolName, pipelineName, projectRoot)
  } catch (error) {
    throw createError({
      statusCode: 500,
      statusMessage: `Pipeline failed to load: ${declared}: ${messageOf(error)}`,
    })
  }
  if (!match) {
    throw createError({
      statusCode: 404,
      statusMessage: pipelineName
        ? `Tool '${toolName}' not found in pipeline '${pipelineName}' (${declared})`
        : `Tool '${toolName}' not found in ${declared}`,
    })
  }

  const logs: string[] = []
  const globalContext = await loadGlobalContext(projectRoot)
  const runId = `tool-${randomUUID()}`
  const runContext: RunContext = {
    runId,
    pipelineId: match.pipelineId,
    startedAt: new Date().toISOString(),
    global: globalContext,
    checkpoint: { stepId: 'standalone', depth: 0, path: ['standalone'] },
    logger: createCapturingLogger(logs),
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

  const envelope = normalizeEnvelope(input as Record<string, unknown>)
  const inputBytes = utf8Bytes(envelope)
  const exchange = toExchange(envelope)
  const startedAt = Date.now()
  let result: Exchange<unknown>
  try {
    result = await match.tool.invoke(exchange, toolContext)
  } catch (error) {
    throw createError({
      statusCode: 500,
      statusMessage: `Tool '${match.tool.name}' failed: ${messageOf(error)}`,
    })
  }

  const persisted = toPersisted(result)
  return {
    id: runId,
    toolName: match.tool.name,
    pipelineId: match.pipelineId,
    toolVersion: match.tool.version,
    output: persisted,
    durationMs: Date.now() - startedAt,
    inputBytes,
    outputBytes: utf8Bytes(persisted),
    logCount: logs.length,
    logs,
  }
})

/**
 * Normalise the drawer's exchange JSON into the full `ExchangeInput` shape before `toExchange`.
 *
 * The graph's default template and the args form both spell `variables` loosely — an object map
 * `{ name: value }` or an array of `{ name, value }` — while `toExchange` expects real `Variable`
 * records. Coercing here keeps a default/args submit from crashing on `variables.find`.
 */
function normalizeEnvelope(raw: Record<string, unknown>): ExchangeInput<unknown> {
  const variables: Variable[] = []
  const list = raw.variables
  const add = (name: string, value: unknown): void => {
    variables.push(variable(name, value))
  }
  if (Array.isArray(list)) {
    for (const entry of list) {
      if (typeof entry !== 'object' || entry === null) continue
      const candidate = entry as { name?: unknown; value?: unknown }
      if (typeof candidate.name !== 'string' || candidate.name === '') continue
      add(candidate.name, candidate.value)
    }
  } else if (typeof list === 'object' && list !== null) {
    for (const [name, value] of Object.entries(list)) add(name, value)
  }

  const meta =
    typeof raw.meta === 'object' && raw.meta !== null && !Array.isArray(raw.meta)
      ? (raw.meta as Record<string, unknown>)
      : {}
  return {
    ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
    item: raw.item,
    meta,
    variables,
  }
}

/** UTF-8 byte length of a JSON-encoded value; `undefined` encodes as zero bytes. */
function utf8Bytes(value: unknown): number {
  const text = JSON.stringify(value)
  return text === undefined ? 0 : Buffer.byteLength(text, 'utf8')
}

/** Collect the tool's log lines in the shared one-line format instead of writing to stderr. */
function createCapturingLogger(sink: string[]): Logger {
  const push = (level: string, message: string, meta?: Record<string, unknown>): void => {
    sink.push(formatLogLine(level, message, meta))
  }
  return {
    info: (message, meta) => push('info', message, meta),
    warn: (message, meta) => push('warn', message, meta),
    error: (message, meta) => push('error', message, meta),
    debug: (message, meta) => {
      if (process.env.MT_DEBUG) push('debug', message, meta)
    },
  }
}

function requireField(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw createError({ statusCode: 400, statusMessage: `${field} is required` })
  }
  return value.trim()
}

/** The standalone tool contract is a JSON exchange envelope, never a bare scalar. */
function requireInput(value: unknown): unknown {
  if (value === undefined) {
    throw createError({ statusCode: 400, statusMessage: 'input is required' })
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw createError({ statusCode: 400, statusMessage: 'input must be a JSON object' })
  }
  return value
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message !== '') return message
  }
  return String(error)
}
