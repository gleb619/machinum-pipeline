import { readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import {
  Runner,
  annotate,
  createRunId,
  defineProcess,
  familyFromSource,
  importPipelineModule,
  isPipeline,
  isProcess,
  loadGlobalContext,
  loadRunnable as loadRunnableModule,
  nativeAddonHint,
  packageResolutionHint,
  parseChapterSelection,
  setLogFormat,
  useCase,
} from '@mt/core'
import type { GlobalContext, Pipeline, Process, Runnable } from '@mt/core'

// Ensure built-in sources/targets are registered before resolving URIs
import '@mt/waypoint'

// Side effect: registers the builtin `@mt/filters` set before `loadGlobalContext()`.
import '../utils/filters-config.js'
import { DuplexLogger } from '../utils/logger.js'
import type { LogFormat } from '../utils/logger.js'
import { type RemoteRunFlags, runOnWorker, runRemotePipeline } from '../utils/remote-run.js'
import { RunReporter } from '../utils/run-report.js'
import { runLifecycleScript } from './utils/lifecycle.js'

/** A module export the CLI can run directly. */
export type { Runnable }
export { collectPipelines } from '@mt/core'

export interface RunCommandOptions {
  pipelineFile?: string
  pipelineName?: string
  remote?: RemoteRunFlags
  /** Log output format; `--json`/`--jsonl` select JSONL. */
  format?: LogFormat
  /** Hidden worker-child mode: replay the main-minted run id. */
  runId?: string
  /** Hidden worker-child mode: post events to this main `mt serve`. */
  reportTo?: string
  /** Route to one worker (main-side `POST /api/runs/start`). */
  worker?: string
  /** Route to the first online worker carrying every tag. */
  tags?: string[]
  /** Canonical `MT_ONLY_CHAPTERS` value from `--only`; local runs only. */
  only?: string
}

/**
 * Parse `mt run` flags. `--remote` alone uses `mt.json -> remote.url`;
 * `--remote <url>` overrides it for this invocation only.
 */
export function parseRunArgs(args: readonly string[]): RunCommandOptions {
  const options: RunCommandOptions = {}
  const positional: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === undefined) continue
    if (arg === '--pipeline') {
      const value = args[++index]
      if (value === undefined) throw new Error('--pipeline requires a named export')
      options.pipelineName = value
    } else if (arg === '--remote' || arg.startsWith('--remote=')) {
      const remote = options.remote ?? {}
      options.remote = remote
      const inline = arg.startsWith('--remote=') ? arg.slice('--remote='.length) : undefined
      if (inline !== undefined && inline !== '') {
        remote.url = inline
      } else {
        const next = args[index + 1]
        if (next !== undefined && /^https?:\/\//.test(next)) {
          remote.url = next
          index++
        }
      }
    } else if (arg === '--token-ref' || arg.startsWith('--token-ref=')) {
      const inline = arg.startsWith('--token-ref=') ? arg.slice('--token-ref='.length) : undefined
      const value = inline ?? args[++index]
      if (value === undefined || value === '') throw new Error('--token-ref requires a value')
      options.remote = { ...(options.remote ?? {}), tokenRef: value }
    } else if (arg === '--allow-version-mismatch') {
      options.remote = { ...(options.remote ?? {}), allowVersionMismatch: true }
    } else if (arg === '--run-id' || arg.startsWith('--run-id=')) {
      const inline = arg.startsWith('--run-id=') ? arg.slice('--run-id='.length) : undefined
      const value = inline ?? args[++index]
      if (value === undefined || value === '') throw new Error('--run-id requires a value')
      options.runId = value
    } else if (arg === '--report-to' || arg.startsWith('--report-to=')) {
      const inline = arg.startsWith('--report-to=') ? arg.slice('--report-to='.length) : undefined
      const value = inline ?? args[++index]
      if (value === undefined || value === '') throw new Error('--report-to requires a value')
      options.reportTo = value
    } else if (arg === '--on' || arg.startsWith('--on=')) {
      const inline = arg.startsWith('--on=') ? arg.slice('--on='.length) : undefined
      const value = inline ?? args[++index]
      if (value === undefined || value === '') throw new Error('--on requires a worker name')
      options.worker = value
    } else if (arg === '--tags' || arg.startsWith('--tags=')) {
      const inline = arg.startsWith('--tags=') ? arg.slice('--tags='.length) : undefined
      const value = inline ?? args[++index]
      if (value === undefined || value === '') throw new Error('--tags requires a value')
      options.tags = value
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)
    } else if (arg === '--only' || arg.startsWith('--only=')) {
      const inline = arg.startsWith('--only=') ? arg.slice('--only='.length) : undefined
      options.only = canonicalChapterSelection(inline ?? args[++index])
    } else if (arg === '--json' || arg === '--jsonl') {
      options.format = 'json'
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown run option: ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  const exclusiveFlags = [
    options.remote === undefined ? undefined : '--remote',
    options.worker === undefined ? undefined : '--on',
    options.tags === undefined ? undefined : '--tags',
  ].filter((flag): flag is string => flag !== undefined)
  if (options.only !== undefined && exclusiveFlags.length > 0) {
    throw new Error(`--only applies to local runs only; remove ${exclusiveFlags.join(', ')}`)
  }
  options.pipelineFile = positional[0]
  return options
}

/**
 * `mt run <pipelineFile>` — execute a pipeline or process.
 *
 * Without `--pipeline` the default export wins: a process runs as declared, a
 * pipeline runs alone. Only a module with no default pipeline/process gets an
 * implicit sync process built from every exported pipeline (alphabetical).
 *
 * Usage: mt run ./pipelines/example.ts [--pipeline <name>]
 */
export async function runCommand(args: string[]): Promise<void> {
  const parsed = parseRunArgs(args)
  // Pipeline modules may use the process-wide `log()` singleton; select its
  // format before the module is imported so every engine line stays JSONL.
  setLogFormat(parsed.format ?? 'text')
  if (parsed.pipelineFile === undefined) {
    console.error(
      'Usage: mt run <pipeline.ts> [--pipeline <name>] [--only <1-3,5>] [--remote [url]] [--token-ref <ENV_OR_REF>] [--json|--jsonl]',
    )
    console.error('  Execute a pipeline file (foreground; logs to console + .mt)')
    console.error('  --only <spec>   narrow chapter inputs to a comma list and inclusive ranges')
    console.error('  --json|--jsonl  emit one JSON object per log line (console + run.log)')
    process.exit(1)
  }

  const pipelineFile = parsed.pipelineFile
  const pipelineName = parsed.pipelineName
  const projectRoot = process.cwd()

  if (parsed.worker !== undefined || parsed.tags !== undefined) {
    const logger = new DuplexLogger(join(projectRoot, '.mt', 'runs'), parsed.format)
    let outcome: Awaited<ReturnType<typeof runOnWorker>>
    try {
      outcome = await runOnWorker({
        projectRoot,
        logger,
        remote: parsed.remote ?? {},
        pipelineFile,
        pipelineName,
        ...(parsed.worker === undefined ? {} : { worker: parsed.worker }),
        ...(parsed.tags === undefined ? {} : { tags: parsed.tags }),
      })
    } catch (error) {
      logger.error(`Worker run failed: ${error instanceof Error ? error.message : String(error)}`)
      await logger.flush()
      process.exit(1)
    }
    await logger.flush()
    if (outcome.exitCode !== 0) process.exit(outcome.exitCode)
    return
  }

  if (parsed.remote !== undefined) {
    const logger = new DuplexLogger(join(projectRoot, '.mt', 'runs'), parsed.format)
    const artifactIntervalMs = Number(process.env.MT_REMOTE_ARTIFACT_INTERVAL_MS)
    let outcome: Awaited<ReturnType<typeof runRemotePipeline>>
    try {
      outcome = await runRemotePipeline({
        projectRoot,
        logger,
        remote: parsed.remote,
        pipelineFile,
        pipelineName,
        ...(Number.isFinite(artifactIntervalMs) && artifactIntervalMs > 0
          ? { artifactIntervalMs }
          : {}),
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error(`Remote run failed: ${message}`)
      await logger.flush()
      process.exit(1)
    }
    await logger.flush()
    if (outcome.exitCode !== 0) process.exit(outcome.exitCode)
    return
  }

  const previousOnlyChapters = process.env.MT_ONLY_CHAPTERS
  if (parsed.only !== undefined) process.env.MT_ONLY_CHAPTERS = parsed.only
  try {
    // Load the runnable export (pipeline or process)
    const runnable = await loadRunnable(pipelineFile, pipelineName)

    // Build global context from mt.json
    const globalContext = await loadGlobalContext(projectRoot)

    // Create logger
    const logger = new DuplexLogger(join(projectRoot, '.mt', 'runs'), parsed.format)
    if (parsed.only !== undefined) logger.info(`chapter selection: ${parsed.only} (--only)`)
    const reporter =
      parsed.runId !== undefined && parsed.reportTo !== undefined
        ? new RunReporter({
            mainUrl: parsed.reportTo,
            token: process.env.MT_WORKER_MAIN_TOKEN,
            runId: parsed.runId,
            eventsPath: join(projectRoot, '.mt', 'runs', parsed.runId, 'events.jsonl'),
            logger,
          })
        : undefined

    // Lifecycle hook: scripts.start before the main run. A start-hook failure fails the run.
    await runLifecycleScript(globalContext, 'start', { logger, logFormat: parsed.format })

    // Run identity: unless the caller pinned an id (worker child), derive a human-friendly
    // id + family from the pipeline source so every rerun of one file is grouped together.
    const sourceText =
      parsed.runId === undefined ? await readPipelineSource(projectRoot, pipelineFile) : undefined
    const family = sourceText === undefined ? undefined : familyFromSource(sourceText)
    const generatedRunId = sourceText === undefined ? undefined : createRunId(sourceText)
    const nextRunId = sourceText === undefined ? undefined : () => createRunId(sourceText)

    const failure = isProcess(runnable)
      ? await runProcess(
          runnable,
          pipelineFile,
          pipelineName,
          globalContext,
          projectRoot,
          logger,
          parsed.format,
          family,
          nextRunId,
        )
      : await runPipeline(
          runnable,
          pipelineFile,
          pipelineName,
          globalContext,
          projectRoot,
          logger,
          parsed.format,
          parsed.runId ?? generatedRunId,
          reporter,
          family,
        )

    // scripts.end runs on success AND failure; an end-hook error must not mask the outcome.
    await runSwallowingHookErrors(globalContext, 'end', { logger, logFormat: parsed.format })

    // scripts.exit runs once as the process is about to leave, after end.
    await runSwallowingHookErrors(globalContext, 'exit', { logger, logFormat: parsed.format })

    // Make sure the per-run log file is fully written before the process exits
    await logger.flush()

    if (failure !== undefined) process.exit(1)
  } finally {
    if (parsed.only !== undefined) {
      if (previousOnlyChapters === undefined)
        Reflect.deleteProperty(process.env, 'MT_ONLY_CHAPTERS')
      else process.env.MT_ONLY_CHAPTERS = previousOnlyChapters
    }
  }
}

annotate(
  runCommand,
  useCase('UC005', {
    name: 'Run a pipeline (foreground)',
    description: 'Execute a pipeline from the CLI with live console logs.',
  }),
)

/** Run one pipeline through its own Runner. Returns the failure, if any. */
async function runPipeline(
  pipeline: Pipeline,
  pipelineFile: string,
  pipelineName: string | undefined,
  globalContext: GlobalContext,
  projectRoot: string,
  logger: DuplexLogger,
  logFormat: LogFormat | undefined,
  runId?: string,
  reporter?: RunReporter,
  family?: string,
): Promise<unknown> {
  logger.info(`Starting pipeline: ${pipeline.id}`)
  logger.info(`Pipeline file: ${pipelineFile}`)

  // Create and start runner (record provenance so `mt resume <runId>` finds the file)
  const runner = new Runner(pipeline, globalContext, {
    pipelineFile: relative(projectRoot, resolve(projectRoot, pipelineFile)),
    pipelineName,
    ...(logFormat === undefined ? {} : { logFormat }),
    ...(runId === undefined ? {} : { runId }),
    ...(family === undefined ? {} : { family }),
  })

  process.on('SIGINT', async () => {
    logger.warn('SIGINT received: pausing pipeline...')
    await runner.pause()
    await reporter?.flush()
    await runSwallowingHookErrors(globalContext, 'stop', { logger, logFormat })
    await runSwallowingHookErrors(globalContext, 'exit', { logger, logFormat })
    logger.info(`Pipeline paused. Run ID: ${runner.getRunId()}`)
    logger.info(`Resume with: mt resume ${runner.getRunId()}`)
    await logger.flush()
    process.exit(0)
  })

  try {
    // start() mints the run id synchronously — bind the logger before awaiting the run,
    // so every CLI log line lands in .mt/runs/<runId>/run.log
    const startPromise = runner.start()
    const activeRunId = runner.getRunId()
    if (activeRunId) logger.setRunId(activeRunId)
    await reporter?.start()
    try {
      const runContext = await startPromise
      logger.info(`Pipeline complete. Run ID: ${runContext.runId}`)
      return undefined
    } finally {
      await reporter?.flush()
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    const hint = nativeAddonHint(error) || packageResolutionHint(error)
    logger.error(`Pipeline failed: ${errorMessage}${hint}`)
    await runSwallowingHookErrors(globalContext, 'error', { logger, logFormat })
    return error
  }
}

/** Run a process, collecting each Runner so SIGINT and the final report cover all pipelines. */
async function runProcess(
  proc: Process,
  pipelineFile: string,
  pipelineName: string | undefined,
  globalContext: GlobalContext,
  projectRoot: string,
  logger: DuplexLogger,
  logFormat: LogFormat | undefined,
  family?: string,
  runIdFor?: () => string,
): Promise<unknown> {
  logger.info(
    `Starting process: ${proc.id} (${proc.pipelines.length} pipelines, mode: ${proc.mode})`,
  )
  logger.info(`Pipeline file: ${pipelineFile}`)

  const running: Array<{ runner: Runner; pipeline: Pipeline }> = []

  process.on('SIGINT', async () => {
    logger.warn('SIGINT received: pausing process...')
    for (const { runner } of running) await runner.pause()
    await runSwallowingHookErrors(globalContext, 'stop', { logger, logFormat })
    await runSwallowingHookErrors(globalContext, 'exit', { logger, logFormat })
    logger.info('Process paused.')
    for (const { runner, pipeline } of running) {
      logger.info(`${pipeline.id} -> ${runner.getRunId()}`)
    }
    await logger.flush()
    process.exit(0)
  })

  try {
    await proc.run(globalContext, {
      pipelineFile: relative(projectRoot, resolve(projectRoot, pipelineFile)),
      pipelineName,
      ...(logFormat === undefined ? {} : { logFormat }),
      ...(family === undefined ? {} : { family }),
      ...(runIdFor === undefined ? {} : { runIdFor: () => runIdFor() }),
      onRunner: (runner, pipeline) => {
        running.push({ runner, pipeline })
        // start() mints the run id synchronously, before onRunner is called.
        const runId = runner.getRunId()
        if (runId) logger.setRunId(runId)
      },
    })
    logger.info(`Process complete: ${proc.id}`)
    for (const { runner, pipeline } of running) {
      logger.info(`${pipeline.id} -> ${runner.getRunId()}`)
    }
    return undefined
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    const hint = nativeAddonHint(error) || packageResolutionHint(error)
    logger.error(`Process failed: ${errorMessage}${hint}`)
    await runSwallowingHookErrors(globalContext, 'error', { logger, logFormat })
    return error
  }
}

/**
 * Run a lifecycle hook and log hook errors without letting them change the
 * command's outcome. Used for `end`, `exit`, `error`, and `stop` hooks.
 */
async function runSwallowingHookErrors(
  ctx: GlobalContext,
  name: import('./utils/lifecycle.js').LifecycleHookName,
  options: { logger: Pick<import('@mt/core').Logger, 'info' | 'warn'>; logFormat?: LogFormat },
): Promise<void> {
  try {
    await runLifecycleScript(ctx, name, options)
  } catch (hookError) {
    const hookMessage = hookError instanceof Error ? hookError.message : String(hookError)
    options.logger.warn(`${name} hook failed: ${hookMessage}`)
  }
}

/**
 * Read the pipeline module source for identity derivation. Best-effort: a read failure keeps
 * the previous UUID behaviour instead of blocking the run (the loader will report the real error).
 */
async function readPipelineSource(
  projectRoot: string,
  pipelineFile: string,
): Promise<string | undefined> {
  try {
    return await readFile(resolve(projectRoot, pipelineFile), 'utf-8')
  } catch {
    return undefined
  }
}

/**
 * Resolve the runnable export for `mt run`: the CLI resolves a project-relative path against its
 * cwd and core does the rest (core requires an absolute path — a server resolves inside its root).
 */
export async function loadRunnable(filePath: string, name?: string): Promise<Runnable> {
  return loadRunnableModule(resolve(process.cwd(), filePath), name)
}

/** Validate `--only` against the shared chapter grammar and return the canonical env value. */
function canonicalChapterSelection(raw: string | undefined): string {
  if (raw === undefined) {
    throw new Error('--only requires a chapter selection (for example --only 1-3,5)')
  }
  const selection = parseChapterSelection(raw, { strict: true })
  if (selection === undefined) {
    throw new Error(
      `--only '${raw}' selects no chapters; use positive chapter numbers (for example --only 1,2,3)`,
    )
  }
  return [...selection].join(',')
}
