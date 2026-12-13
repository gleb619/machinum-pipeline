import { relative } from 'node:path'
import type { Pipeline } from '@mt/core'
import {
  Runner,
  discoverPipelines,
  importPipelineModule,
  isPipeline,
  loadGlobalContext,
} from '@mt/core'
import type { PipelineInfo } from './types.js'
import { readOptionalArgs, resolveInsideRoot } from './util.js'

/** List the pipelines declared in the project's `mt.json`. */
export async function listPipelines(
  _args: Record<string, unknown>,
  projectRoot: string,
): Promise<PipelineInfo[]> {
  const pipelines = await discoverPipelines(projectRoot)
  return pipelines.map((pipeline) => ({
    file: relative(projectRoot, pipeline.path),
    declared: pipeline.declared,
    path: pipeline.path,
  }))
}

/**
 * Background runs started by `pipelines.run` that have not settled yet.
 *
 * The MCP server speaks stdio: when the client disconnects, stdin hits EOF and
 * the server would exit, killing every in-flight run mid-step and leaving
 * `state.json` stuck at `running` with no process behind it. The server drains
 * this set before exiting, so a disconnected client never orphans a run.
 */
export const activeRuns = new Set<Promise<unknown>>()

/**
 * Start a pipeline run in the background.
 *
 * The run is fire-and-forget: the response carries the run id as soon as the
 * Runner minted it, so the caller never waits for the pipeline to finish.
 */
export async function runPipeline(
  args: Record<string, unknown>,
  projectRoot: string,
): Promise<{ runId: string }> {
  const file = args.file
  if (typeof file !== 'string' || file.trim() === '') {
    throw new Error("Invalid arguments for 'pipelines.run': 'file' must be a non-empty string")
  }
  const pipelineArgs = readOptionalArgs(args.args)
  const resolvedPath = resolveInsideRoot(projectRoot, file)

  const pipelineModule = await importPipelineModule(resolvedPath)
  const pipeline = resolvePipeline(pipelineModule, pipelineArgs, file)

  const globalContext = await loadGlobalContext(projectRoot)
  const runner = new Runner(pipeline, globalContext, {
    pipelineFile: relative(projectRoot, resolvedPath),
  })

  // start() mints the run id before its first await, so it is readable right away.
  const running = runner.start()
  const runId = runner.getRunId()
  // Attach the failure handler first: the tracked promise must never reject, or
  // the drain would turn a failed run into an unhandled rejection.
  const tracked = running.catch((error: unknown) => {
    console.error(`[mcp] Background run failed (runId: ${runId}):`, error)
  })
  // Track the run so the server can drain it when stdin closes.
  activeRuns.add(tracked)
  void tracked.finally(() => {
    activeRuns.delete(tracked)
  })

  if (!runId) {
    throw new Error(`Failed to start pipeline: ${file} (no run id was minted)`)
  }
  return { runId }
}

/**
 * Pick the pipeline out of a loaded module.
 *
 * A default export that is a function is treated as a factory and called with
 * the run arguments; any other export is used as the pipeline itself.
 */
function resolvePipeline(
  pipelineModule: Record<string, unknown>,
  args: Record<string, unknown> | undefined,
  file: string,
): Pipeline {
  const exported = pipelineModule.default ?? pipelineModule.pipeline
  const candidate =
    typeof exported === 'function'
      ? (exported as (runArgs: Record<string, unknown>) => unknown)(args ?? {})
      : exported

  if (!isPipeline(candidate)) {
    throw new Error(
      `Invalid pipeline module: ${file} (expected a default export created by definePipeline())`,
    )
  }
  return candidate
}
