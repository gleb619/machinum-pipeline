import { delimiter, isAbsolute, relative, resolve, sep } from 'node:path'
import type { Pipeline, PipelineStep, Tool } from '@mt/core'
import type { ToolCallResult } from './types.js'

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Build the MCP error payload: a single text block flagged as an error. */
export function errorResult(text: string): ToolCallResult {
  return { content: [{ type: 'text', text }], isError: true }
}

/** Project root of the server: explicit argument, then `MT_PROJECT_ROOT`, then cwd. */
export function resolveProjectRoot(projectRoot?: string): string {
  if (projectRoot && projectRoot.trim() !== '') return resolve(projectRoot)
  const fromEnv = process.env.MT_PROJECT_ROOT
  return resolve(fromEnv && fromEnv.trim() !== '' ? fromEnv : process.cwd())
}

/**
 * Resolve `requested` against `root`, keeping the result inside `root`.
 * Absolute paths and `..` segments are rejected outright — a tool argument
 * must never reach outside the project it was called for.
 */
export function resolveInsideRoot(root: string, requested: string): string {
  if (isAbsolute(requested)) {
    throw new Error(`Absolute paths are not allowed: ${requested}`)
  }
  if (requested.split(/[\\/]/).includes('..')) {
    throw new Error(`Path traversal is not allowed: ${requested}`)
  }

  const base = resolve(root)
  const target = resolve(base, requested)
  const rel = relative(base, target)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Path outside project root: ${requested}`)
  }
  return target
}

/** A run id must be a single directory name inside `.mt/runs`. */
export function assertSafeRunId(runId: string): void {
  const separators = ['/', '\\', delimiter]
  if (runId.includes('..') || separators.some((separator) => runId.includes(separator))) {
    throw new Error(`Invalid runId: ${runId}`)
  }
}

/** Validate the optional `args` object of `pipelines.run`. */
export function readOptionalArgs(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error("Invalid arguments for 'pipelines.run': 'args' must be an object")
  }
  return value as Record<string, unknown>
}

/** A required non-empty string argument of a named tool. */
export function readRequiredString(
  args: Record<string, unknown>,
  tool: string,
  key: string,
): string {
  const value = args[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Invalid arguments for '${tool}': '${key}' must be a non-empty string`)
  }
  return value
}

/** True when the value looks like a Tool (name + invoke). */
export function isTool(value: unknown): value is Tool<unknown, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { name?: unknown; invoke?: unknown }
  return typeof candidate.name === 'string' && typeof candidate.invoke === 'function'
}

/** Tools used by the tool steps of one pipeline. */
export function toolsOf(pipeline: Pipeline): Tool<unknown, unknown>[] {
  const tools: Tool<unknown, unknown>[] = []
  for (const step of pipeline.steps as PipelineStep[]) {
    if (step.type !== 'tool') continue
    const tool = (step.config as { tool?: unknown }).tool
    if (isTool(tool)) tools.push(tool)
  }
  return tools
}

/** True when the value looks like a `Pipeline` (has an id and a step list). */
export function isPipeline(value: unknown): value is Pipeline {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { id?: unknown; steps?: unknown }
  return typeof candidate.id === 'string' && Array.isArray(candidate.steps)
}
