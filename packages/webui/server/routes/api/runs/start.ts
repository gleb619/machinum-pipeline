import { randomUUID } from 'node:crypto'
import { access, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { GlobalContext, Pipeline, Process, RunLogLevel } from '@mt/core'
import {
  Runner,
  collectPipelines,
  createConsoleLogger,
  createRunId,
  familyFromSource,
  importPipelineModule,
  isNativeAddonError,
  isProcess,
  isPackageResolutionError,
  loadGlobalContext,
  nativeAddonHint,
  normalizeSyncPath,
  packageResolutionHint,
} from '@mt/core'
import { createError, defineEventHandler, readBody } from 'h3'
import { PathOutsideRootError, resolveInsideRoot } from '../../../utils/resolve-inside-root.js'
import { withProjectRootEnv } from '../../../utils/project-root-env.js'
import { projectRootFor } from '../../../utils/run-dir.js'
import {
  attachProjectRunner,
  claimProjectRun,
  registerRunner,
  releaseProjectRun,
  removeRunner,
} from '../../../utils/runner-registry.js'
import {
  attachWorkerRun,
  dispatchWorkerSignal,
  findWorkerByTags,
  getWorker,
} from '../../../utils/worker-registry.js'
import { createWorkerRunRecord } from '../../../utils/worker-run-record.js'

interface StartRunBody {
  pipeline: string
  projectId?: string
  pipelineName?: string
  /** Route to one worker by id. */
  worker?: string
  /** Route to the first online worker carrying every tag. */
  tags?: string[]
  /** Replay-to-step: pause after this 1-based engine step and persist its exchange. */
  stopAfter?: { stepIndex: number }
  /** Graph "Run" sheet: tool input values keyed by declared arg name. */
  args?: Record<string, string>
  /** Graph "Run" sheet: JSON payload seeded into the first exchange of the root source. */
  input?: unknown
  /** Per-step runtime trace. Enabled by default; send `trace: false` to opt out. */
  trace?: boolean
  /** Minimum severity kept by this run's logger (webui run drawer, T459). */
  logLevel?: unknown
}

export default defineEventHandler(async (event) => {
  const body = await readBody<StartRunBody>(event)
  if (!body?.pipeline) {
    throw createError({ statusCode: 400, statusMessage: 'Missing pipeline path' })
  }
  const stopAfter = resolveStopAfter(body.stopAfter)
  const seed = resolveSeed(body)
  const logLevel = resolveLogLevel(body.logLevel)

  const projectRoot = projectRootFor(event, body.projectId)
  const declaredPath = body.pipeline

  if (body.worker !== undefined || body.tags !== undefined) {
    return dispatchToWorker(body, projectRoot)
  }

  const claimed = body.projectId !== undefined && claimProjectRun(body.projectId)
  if (body.projectId !== undefined && !claimed) {
    throw createError({
      statusCode: 409,
      statusMessage: `A run is already active for project '${body.projectId}'`,
    })
  }

  try {
    let resolvedPath: string
    try {
      resolvedPath = resolveInsideRoot(projectRoot, declaredPath)
    } catch (err) {
      if (err instanceof PathOutsideRootError) {
        throw createError({ statusCode: 400, statusMessage: 'Pipeline path outside project' })
      }
      throw err
    }

    try {
      await access(resolvedPath)
    } catch {
      throw createError({ statusCode: 404, statusMessage: `Pipeline not found: ${declaredPath}` })
    }

    let pipelineModule: Record<string, unknown>
    try {
      // Sample pipelines read mt.json at module scope through a helper that honours
      // MT_PROJECT_ROOT; the server cwd is not the served project, so pin it while loading.
      pipelineModule = (await withProjectRootEnv(projectRoot, () =>
        importPipelineModule(resolvedPath),
      )) as Record<string, unknown>
    } catch (err) {
      if (isNativeAddonError(err) || isPackageResolutionError(err)) {
        const hint = nativeAddonHint(err) || packageResolutionHint(err)
        throw createError({
          statusCode: 400,
          statusMessage: `Pipeline cannot be loaded: ${declaredPath}${hint}`,
        })
      }
      const message = err instanceof Error ? err.message : String(err)
      throw createError({
        statusCode: 500,
        statusMessage: `Pipeline failed to load: ${declaredPath}: ${message}`,
      })
    }

    const target = resolveRunTarget(pipelineModule, body.pipelineName || undefined)
    if (target === undefined) {
      throw createError({
        statusCode: 400,
        statusMessage: body.pipelineName
          ? `Invalid pipeline module: ${declaredPath} (named export '${body.pipelineName}' not found or invalid)`
          : `Invalid pipeline module: ${declaredPath} (must export default definePipeline(...))`,
      })
    }
    const { pipeline } = target

    const globalContext = await loadGlobalContext(projectRoot)
    const sourceText = await readFile(resolvedPath, 'utf-8')
    const family = familyFromSource(sourceText)

    // A default-exported process with no explicit child selection runs every pipeline.
    const defaultProcess = body.pipelineName === undefined ? defaultProcessOf(pipelineModule) : undefined
    if (defaultProcess !== undefined) {
      return await startProcessRuns({
        proc: defaultProcess,
        module: pipelineModule,
        body,
        projectRoot,
        resolvedPath,
        sourceText,
        family,
        globalContext,
        stopAfter,
        seed,
        logLevel,
      })
    }

    const runId = createRunId(sourceText)
    const runner = new Runner(pipeline, globalContext, {
      pipelineFile: relative(projectRoot, resolvedPath),
      pipelineName: target.exportName,
      runId,
      family,
      ...(stopAfter ? { debug: { stopAfterStep: stopAfter.stepIndex } } : {}),
      ...(seed ? { seed } : {}),
      ...(logLevel === undefined ? {} : { logLevel }),
      // WebUI/TUI launches trace steps by default (the run UI shows timings + before/after).
      traceSteps: body.trace !== false,
    })

    // Fire-and-forget: start the run in background. The id was assigned in the options,
    // so it is known (and registered) before the first await.
    const running = runner.start()
    registerRunner(runId, runner)
    if (body.projectId !== undefined) attachProjectRunner(body.projectId, runner)

    const logger = createConsoleLogger()
    running
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        logger.error(`[run:${runId}] Background run failed: ${message}`)
      })
      .finally(() => {
        // done/failed: pause/resume must not reach a Runner that can no longer run
        removeRunner(runId)
        if (body.projectId !== undefined) releaseProjectRun(body.projectId, runner)
      })

    // The run id is minted before the first persist; wait for the event log so the
    // client's first SSE connect does not race the file creation.
    await waitForFile(join(projectRoot, '.mt', 'runs', runId, 'events.jsonl'))

    return {
      runId,
      family,
      projectId: body.projectId,
      pipelineId: pipeline.id,
      pipelineName: target.exportName ?? pipeline.id,
    }
  } catch (err) {
    if (body.projectId !== undefined && claimed) releaseProjectRun(body.projectId)
    throw err
  }
})

/** The `default`/`pipeline` export when it is a runnable process (multi-child run). */
function defaultProcessOf(mod: Record<string, unknown>): Process | undefined {
  const primaryKey = 'default' in mod ? 'default' : 'pipeline' in mod ? 'pipeline' : undefined
  if (primaryKey === undefined) return undefined
  const primary = mod[primaryKey]
  return isProcess(primary) ? primary : undefined
}

interface ProcessStartInput {
  proc: Process
  module: Record<string, unknown>
  body: StartRunBody
  projectRoot: string
  resolvedPath: string
  sourceText: string
  family: string
  globalContext: GlobalContext
  stopAfter?: { stepIndex: number }
  seed?: { args?: Record<string, string>; input?: unknown }
  logLevel?: RunLogLevel
}

/**
 * Start every pipeline of a process, one Runner/run id each (declaration order), sharing one
 * family. Sync mode starts each run after the previous one settles; parallel mode starts all
 * at once. The HTTP response returns immediately after the first run's event log exists.
 */
async function startProcessRuns(input: ProcessStartInput): Promise<{
  runId: string
  runIds: string[]
  family: string
  projectId?: string
  pipelineId: string
  pipelineName: string
}> {
  const { proc, module, body, projectRoot, resolvedPath, sourceText, family, globalContext } = input
  const pipelines = [...proc.pipelines]
  if (pipelines.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Process has no pipelines' })
  }

  const pipelineFile = relative(projectRoot, resolvedPath)
  const runners: Runner[] = []
  const runIds: string[] = []
  for (const [index, pipeline] of pipelines.entries()) {
    const runId = createRunId(sourceText)
    const first = index === 0
    const runner = new Runner(pipeline, globalContext, {
      pipelineFile,
      pipelineName: exportKeyOf(module, pipeline) ?? proc.id,
      runId,
      family,
      // Replay/seed options target the pipeline the old single-run route would have run.
      ...(first && input.stopAfter
        ? { debug: { stopAfterStep: input.stopAfter.stepIndex } }
        : {}),
      ...(first && input.seed ? { seed: input.seed } : {}),
      ...(input.logLevel === undefined ? {} : { logLevel: input.logLevel }),
      traceSteps: body.trace !== false,
    })
    runIds.push(runId)
    runners.push(runner)
    registerRunner(runId, runner)
  }

  const firstRunner = runners[0]
  const firstRunId = runIds[0]
  if (firstRunner === undefined || firstRunId === undefined) {
    throw createError({ statusCode: 500, statusMessage: 'Runner did not mint a run id' })
  }
  if (body.projectId !== undefined) attachProjectRunner(body.projectId, firstRunner)

  const logger = createConsoleLogger()
  const launch = (runner: Runner, runId: string): Promise<unknown> =>
    runner.start().finally(() => {
      removeRunner(runId)
      if (body.projectId !== undefined) releaseProjectRun(body.projectId, runner)
    })

  // Fire-and-forget the loop; each Runner registers itself before this returns.
  const loop = (async () => {
    if (proc.mode === 'parallel') {
      await Promise.all(runners.map((runner, index) => launch(runner, runIds[index] ?? '')))
      return
    }
    for (const [index, runner] of runners.entries()) {
      await launch(runner, runIds[index] ?? '')
    }
  })()
  void loop.catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    logger.error(`[run:${firstRunId}] Background process failed: ${message}`)
    // Sync mode stops after a failure: unstarted siblings must not stay in the registry.
    for (const runId of runIds) removeRunner(runId)
  })

  await waitForFile(join(projectRoot, '.mt', 'runs', firstRunId, 'events.jsonl'))

  return {
    runId: firstRunId,
    runIds,
    family,
    projectId: body.projectId,
    pipelineId: proc.id,
    pipelineName: proc.id,
  }
}

/** A runnable pipeline resolved from a pipeline module. */
interface RunTarget {
  pipeline: Pipeline
  /**
   * Export key recorded as run provenance (`mt resume`). For a process child this is the
   * pipeline's own export when present, otherwise the process export (resume finds the child
   * by id inside it).
   */
  exportName?: string
}

/**
 * Resolve the runnable pipeline of a module.
 *
 * A module may export a pipeline (`definePipeline`), a process (`defineProcess`) grouping
 * several pipelines, or plain named pipelines. A `pipelineName` selects one pipeline; without
 * it a default-exported process is handled separately by {@link startProcessRuns}, and any
 * other module resolves to one pipeline (a non-default process falls back to its first child).
 */
function resolveRunTarget(
  mod: Record<string, unknown>,
  pipelineName?: string,
): RunTarget | undefined {
  return pipelineName === undefined
    ? resolveDefaultTarget(mod)
    : resolveNamedTarget(mod, pipelineName)
}

/** Default run: the `default`/`pipeline` export, else the first exported pipeline. */
function resolveDefaultTarget(mod: Record<string, unknown>): RunTarget | undefined {
  const primaryKey = 'default' in mod ? 'default' : 'pipeline' in mod ? 'pipeline' : undefined
  if (primaryKey !== undefined) {
    const primary = mod[primaryKey]
    if (isPipelineLike(primary)) return { pipeline: primary, exportName: primaryKey }
    if (isProcess(primary)) return firstPipeline(mod, primary, primaryKey)
  }
  const first = collectPipelines(mod)[0]
  if (first === undefined) return undefined
  return { pipeline: first, exportName: exportKeyOf(mod, first) }
}

/**
 * Resolve `pipelineName` from the module. The graph UI sends a pipeline **id**
 * (`pipe03-tool-chain`), not the export name (`toolChainPipeline`), so accept both: an exact
 * export key, an exported pipeline with that id, or a child of an exported process.
 */
function resolveNamedTarget(
  mod: Record<string, unknown>,
  name: string,
): RunTarget | undefined {
  const direct = mod[name]
  if (isPipelineLike(direct)) return { pipeline: direct, exportName: name }
  if (isProcess(direct)) return firstPipeline(mod, direct, name)
  for (const [key, value] of Object.entries(mod)) {
    if (isPipelineLike(value) && value.id === name) return { pipeline: value, exportName: key }
    if (isProcess(value)) {
      const child = value.pipelines.find((pipeline) => pipeline.id === name)
      if (child !== undefined) {
        return { pipeline: child, exportName: exportKeyOf(mod, child) ?? key }
      }
    }
  }
  return undefined
}

/** First pipeline of a process, preferring its own export key over the process export. */
function firstPipeline(
  mod: Record<string, unknown>,
  proc: Process,
  processKey: string,
): RunTarget | undefined {
  const first = proc.pipelines[0]
  if (first === undefined) return undefined
  return { pipeline: first, exportName: exportKeyOf(mod, first) ?? processKey }
}

/** Export key holding `pipeline` by identity, if the module re-exports it directly. */
function exportKeyOf(mod: Record<string, unknown>, pipeline: Pipeline): string | undefined {
  for (const [key, value] of Object.entries(mod)) {
    if (value === pipeline) return key
  }
  return undefined
}

/**
 * Worker routing (T205): main mints the run id, creates the run record, then sends the
 * `run` signal. The worker child executes the pipeline; events arrive through the
 * events ingest endpoint, so `mt ls runs` / `mt inspect` / webui work unchanged.
 */
async function dispatchToWorker(
  body: StartRunBody,
  projectRoot: string,
): Promise<{ runId: string; workerId: string }> {
  const worker =
    body.worker === undefined
      ? await findWorkerByTags(projectRoot, body.tags ?? [])
      : await getWorker(projectRoot, body.worker)
  if (worker === undefined || worker.status === 'lost') {
    throw createError({
      statusCode: 409,
      statusMessage:
        body.worker === undefined
          ? `No online worker matches tags: ${(body.tags ?? []).join(',')}`
          : `Worker is not online: ${body.worker}`,
    })
  }
  if (body.tags?.some((tag) => !worker.tags.includes(tag))) {
    throw createError({
      statusCode: 409,
      statusMessage: `Worker '${worker.id}' does not carry the requested tags`,
    })
  }

  const pipeline = normalizeSyncPath(body.pipeline)
  if (pipeline === undefined) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid pipeline path' })
  }
  try {
    await access(join(projectRoot, ...pipeline.split('/')))
  } catch {
    throw createError({ statusCode: 404, statusMessage: `Pipeline not found: ${body.pipeline}` })
  }

  const runId = randomUUID()
  await createWorkerRunRecord(projectRoot, {
    runId,
    pipeline,
    ...(body.pipelineName === undefined ? {} : { pipelineName: body.pipelineName }),
  })
  await attachWorkerRun(projectRoot, worker.id, runId)
  await dispatchWorkerSignal(projectRoot, worker.id, 'run', {
    runId,
    pipeline,
    ...(body.pipelineName === undefined ? {} : { pipelineName: body.pipelineName }),
  })
  return { runId, workerId: worker.id }
}

/** Every level accepted by `RunnerOptions.logLevel`. */
// constants-allow: typed with a module-local type
const RUN_LOG_LEVELS: readonly RunLogLevel[] = ['debug', 'info', 'warn', 'error', 'silent']

/**
 * Validate the run log level. Absent/`null`/`''` means "keep the process default"; anything
 * else must be one of {@link RUN_LOG_LEVELS} (400 otherwise).
 */
function resolveLogLevel(value: unknown): RunLogLevel | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string' && (RUN_LOG_LEVELS as readonly string[]).includes(value)) {
    return value as RunLogLevel
  }
  throw createError({
    statusCode: 400,
    statusMessage: `logLevel must be one of: ${RUN_LOG_LEVELS.join(', ')}`,
  })
}

/**
 * Validate the replay-to-step selector: a positive integer engine step index (1-based).
 * `undefined`/`null` means "no stop"; anything else malformed is a 400.
 */
function resolveStopAfter(value: unknown): { stepIndex: number } | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'stopAfter must be an object like { stepIndex: number }',
    })
  }
  const stepIndex = (value as { stepIndex?: unknown }).stepIndex
  if (typeof stepIndex !== 'number' || !Number.isInteger(stepIndex) || stepIndex < 1) {
    throw createError({
      statusCode: 400,
      statusMessage: 'stopAfter.stepIndex must be a positive integer',
    })
  }
  return { stepIndex }
}

/**
 * Validate the graph "Run" sheet payload: `args` must be a flat `{ name: string }` map and
 * `input` any JSON value. `null` is treated as absent so a cleared form field is harmless.
 */
function resolveSeed(
  body: StartRunBody,
): { args?: Record<string, string>; input?: unknown } | undefined {
  const rawArgs = body.args
  const hasInput = body.input !== undefined
  if ((rawArgs === undefined || rawArgs === null) && !hasInput) return undefined

  const seed: { args?: Record<string, string>; input?: unknown } = {}
  if (rawArgs !== undefined && rawArgs !== null) {
    if (typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'args must be a flat object of string values',
      })
    }
    for (const [name, value] of Object.entries(rawArgs)) {
      if (typeof value !== 'string') {
        throw createError({
          statusCode: 400,
          statusMessage: `args.${name} must be a string`,
        })
      }
    }
    seed.args = { ...rawArgs }
  }
  if (hasInput) seed.input = body.input
  return seed
}

function isPipelineLike(value: unknown): value is Pipeline {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string' &&
    Array.isArray((value as { steps?: unknown }).steps)
  )
}

async function waitForFile(path: string, timeoutMs = 1_500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await access(path)
      return
    } catch {
      await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 20))
    }
  }
}
