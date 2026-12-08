import { join, relative, resolve } from 'node:path'
import {
  Runner,
  Store,
  annotate,
  importPipelineModule,
  isPipeline,
  isProcess,
  loadGlobalContext,
  nativeAddonHint,
  packageResolutionHint,
  parseChapterSelection,
  setLogFormat,
  useCase,
} from '@mt/core'
import type { Pipeline, Process, RunStateData } from '@mt/core'
// Side effect: registers the builtin `@mt/filters` set before `loadGlobalContext()`.
import '../utils/filters-config.js'
import { DuplexLogger } from '../utils/logger.js'
import type { LogFormat } from '../utils/logger.js'
import { type RemoteRunFlags, resumeRemotePipeline } from '../utils/remote-run.js'
import { RunReporter } from '../utils/run-report.js'
import { runLifecycleScript } from './utils/lifecycle.js'

export interface ResumeCommandOptions {
  runId?: string
  pipelineFile?: string
  remote?: RemoteRunFlags
  /** Log output format; `--json`/`--jsonl` select JSONL. */
  format?: LogFormat
  /** Hidden worker-child mode: post events to this main `mt serve`. */
  reportTo?: string
}

/** Parse `mt resume` flags; `--remote` switches to remote re-attach mode. */
export function parseResumeArgs(args: readonly string[]): ResumeCommandOptions {
  const options: ResumeCommandOptions = {}
  const positional: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === undefined) continue
    if (arg === '--remote' || arg.startsWith('--remote=')) {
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
    } else if (arg === '--report-to' || arg.startsWith('--report-to=')) {
      const inline = arg.startsWith('--report-to=') ? arg.slice('--report-to='.length) : undefined
      const value = inline ?? args[++index]
      if (value === undefined || value === '') throw new Error('--report-to requires a value')
      options.reportTo = value
    } else if (arg === '--json' || arg === '--jsonl') {
      options.format = 'json'
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown resume option: ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  options.runId = positional[0]
  options.pipelineFile = positional[1]
  return options
}

/**
 * `mt resume <runId> [pipeline.ts]` — resume a previous run.
 *
 * The pipeline file recorded in `.mt/runs/<runId>/state.json` is used when no file
 * argument is given, so the operator does not have to remember what started the run.
 * A run always belongs to one pipeline — processes cannot be resumed as a whole.
 */
export async function resumeCommand(args: string[]): Promise<void> {
  const parsed = parseResumeArgs(args)
  // Pipeline modules may use the process-wide `log()` singleton; select its
  // format before the module is imported so every engine line stays JSONL.
  setLogFormat(parsed.format ?? 'text')
  const runId = parsed.runId
  const pipelineFileArg = parsed.pipelineFile
  if (!runId) {
    console.error(
      'Usage: mt resume <runId> [pipeline.ts] [--remote [url]] [--token-ref <ENV_OR_REF>] [--json|--jsonl]',
    )
    console.error('  --json|--jsonl  emit one JSON object per log line (console + run.log)')
    process.exit(1)
  }

  const projectRoot = process.cwd()

  if (parsed.remote !== undefined) {
    const logger = new DuplexLogger(join(projectRoot, '.mt', 'runs'), parsed.format)
    const artifactIntervalMs = Number(process.env.MT_REMOTE_ARTIFACT_INTERVAL_MS)
    let outcome: Awaited<ReturnType<typeof resumeRemotePipeline>>
    try {
      outcome = await resumeRemotePipeline({
        projectRoot,
        logger,
        remote: parsed.remote,
        runId,
        ...(Number.isFinite(artifactIntervalMs) && artifactIntervalMs > 0
          ? { artifactIntervalMs }
          : {}),
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error(`Remote resume failed: ${message}`)
      await logger.flush()
      process.exit(1)
    }
    await logger.flush()
    if (outcome.exitCode !== 0) process.exit(outcome.exitCode)
    return
  }

  const store = new Store(join(projectRoot, '.mt'))
  const persistedOnlyChapters = await readPersistedChapterSelection(store, runId)
  const shellOnlyChapters = process.env.MT_ONLY_CHAPTERS
  if (persistedOnlyChapters !== undefined) process.env.MT_ONLY_CHAPTERS = persistedOnlyChapters

  // Build global context
  const globalContext = await loadGlobalContext(projectRoot)

  // Always read state.json: it carries the pipeline id, plus file/name provenance.
  if (!(await store.exists('runs', runId, 'state.json'))) {
    throw new Error(
      `No state found for run '${runId}' (expected .mt/runs/${runId}/state.json). Cannot resume without the recorded pipeline id.`,
    )
  }
  const state = await store.readJson<RunStateData>('runs', runId, 'state.json')
  if (!state.pipelineId) {
    throw new Error(
      `Run '${runId}' has no pipelineId in state.json. Pass the pipeline file explicitly: mt resume ${runId} <pipeline.ts>`,
    )
  }

  const pipelineFile = pipelineFileArg ?? state.pipelineFile
  if (!pipelineFile) {
    throw new Error(
      `Run '${runId}' was started by an older version and has no pipelineFile in state.json. ` +
        `Pass the pipeline file explicitly: mt resume ${runId} <pipeline.ts>`,
    )
  }
  const pipelineName = state.pipelineName

  // Load the pipeline that owns this run (possibly nested in a process export)
  const pipeline = await loadPipeline(pipelineFile, state.pipelineId, pipelineName)

  // Initialize Runner (re-record provenance so later pauses/resumes keep it)
  const pipelineFileRel = relative(projectRoot, resolve(projectRoot, pipelineFile))
  const runner = new Runner(pipeline, globalContext, {
    pipelineFile: pipelineFileRel,
    pipelineName,
    ...(parsed.format === undefined ? {} : { logFormat: parsed.format }),
  })

  // Create logger — the run id is known up front, so logs go straight to the run's log
  const logger = new DuplexLogger(join(projectRoot, '.mt', 'runs'), parsed.format)
  logger.setRunId(runId)
  if (
    persistedOnlyChapters !== undefined &&
    shellOnlyChapters !== undefined &&
    canonicalChapterSelection(shellOnlyChapters) !==
      canonicalChapterSelection(persistedOnlyChapters)
  ) {
    logger.warn(
      `chapter selection: resuming with persisted MT_ONLY_CHAPTERS=${persistedOnlyChapters}; shell value ${shellOnlyChapters} is ignored`,
    )
  }
  const reporter =
    parsed.reportTo === undefined
      ? undefined
      : new RunReporter({
          mainUrl: parsed.reportTo,
          token: process.env.MT_WORKER_MAIN_TOKEN,
          runId,
          eventsPath: join(projectRoot, '.mt', 'runs', runId, 'events.jsonl'),
          logger,
        })

  logger.info(`Resuming pipeline: ${pipeline.id}, runId: ${runId}`)
  await reporter?.start()

  // Lifecycle hook: scripts.resume before resuming. A resume-hook error is logged but does not stop the resume.
  await runSwallowingHookErrors(globalContext, 'resume', { logger, logFormat: parsed.format })

  try {
    const runContext = await runner.resume(runId)
    logger.info(`Pipeline resumed and complete. Run ID: ${runContext.runId}`)
    await reporter?.flush()
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    const hint = nativeAddonHint(error) || packageResolutionHint(error)
    logger.error(`Pipeline resume failed: ${errorMessage}${hint}`)
    await reporter?.flush()
    await runSwallowingHookErrors(globalContext, 'error', { logger, logFormat: parsed.format })
    // Make sure the per-run log file is fully written before the process exits
    await logger.flush()
    process.exit(1)
  }

  await logger.flush()
}

annotate(
  resumeCommand,
  useCase('UC006', {
    name: 'Resume a paused/failed Run',
    description: 'Continue a Run from the last completed checkpoint.',
  }),
)

/**
 * Run a lifecycle hook and log hook errors without letting them change the
 * command's outcome.
 */
async function runSwallowingHookErrors(
  ctx: Awaited<ReturnType<typeof loadGlobalContext>>,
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
 * Load the pipeline that owns a run.
 *
 * A named export is resolved first. Otherwise the module exports are searched for
 * a pipeline with `pipelineId`, including pipelines nested in process exports. A
 * process itself cannot be resumed — only the individual pipeline run can.
 */
async function loadPipeline(
  filePath: string,
  pipelineId: string,
  name?: string,
): Promise<Pipeline> {
  const resolvedPath = resolve(process.cwd(), filePath)
  const mod = (await importPipelineModule(resolvedPath)) as Record<string, unknown>

  if (name) {
    const selected = mod[name]
    if (isProcess(selected)) {
      const nested = findInProcess(selected, pipelineId)
      if (nested) return nested
      throw new Error(
        `Run '${pipelineId}' belongs to a pipeline in process '${selected.id}', but export '${name}' does not contain it. A process cannot be resumed as a whole; select the pipeline export that owns this run.`,
      )
    }
    if (isPipeline(selected) || isLegacyPipeline(selected)) return selected

    throw new Error(
      `Invalid pipeline module: ${filePath}. (named export '${name}' not found or invalid)`,
    )
  }

  for (const value of Object.values(mod)) {
    if (isPipeline(value) && value.id === pipelineId) return value
  }
  for (const value of Object.values(mod)) {
    if (isProcess(value)) {
      const nested = findInProcess(value, pipelineId)
      if (nested) return nested
    }
  }
  for (const value of Object.values(mod)) {
    if (isLegacyPipeline(value) && value.id === pipelineId) return value
  }

  const processIds = Object.values(mod)
    .filter(isProcess)
    .map((proc) => proc.id)
  if (processIds.length > 0) {
    throw new Error(
      `Run '${pipelineId}' belongs to a pipeline in process ${processIds.map((id) => `'${id}'`).join(', ')}, but that pipeline was not found in the module exports. A process cannot be resumed as a whole; select the pipeline export that owns this run.`,
    )
  }

  throw new Error(`Cannot find pipeline '${pipelineId}' among exports of ${filePath}.`)
}

function findInProcess(proc: Process, pipelineId: string): Pipeline | undefined {
  return proc.pipelines.find((pipeline) => pipeline.id === pipelineId)
}

async function readPersistedChapterSelection(
  store: Store,
  runId: string,
): Promise<string | undefined> {
  try {
    const context = await store.readJson<{
      chapterSelection?: string
      global?: { env?: Record<string, string | undefined> }
    }>('runs', runId, 'context.json')
    // Runs persisted before context.json stopped carrying env keep their selection there.
    const value = context.chapterSelection ?? context.global?.env?.MT_ONLY_CHAPTERS
    return value === undefined || value === '' ? undefined : value
  } catch {
    return undefined
  }
}

function canonicalChapterSelection(value: string): string {
  const selection = parseChapterSelection(value)
  return selection === undefined ? value.trim() : [...selection].join(',')
}

function isLegacyPipeline(value: unknown): value is Pipeline {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string'
  )
}
