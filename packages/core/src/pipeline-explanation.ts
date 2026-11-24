import { relative, resolve } from 'node:path'
import { DEFAULT_MT_CONFIG, readMtConfig } from './config.js'
import { registerConfiguredFilters } from './configured-filters.js'
import { DEFAULT_BATCH_SIZE } from './constants.js'
import type { ErrorPolicy } from './contexts.js'
import { resolveRetryPolicy } from './engine/retry.js'
import type { PartialRetryPolicy } from './engine/retry.js'
import { isProcess } from './process.js'
import { loadRunnable } from './runnable-loader.js'
import type { LoadRunnableOptions } from './runnable-loader.js'
import type {
  MtConfig,
  Pipeline,
  PipelineStep,
  Process,
  RetryPolicy,
  Settings,
  Source,
  Splitter,
  Target,
  Tool,
} from './types.js'
import { registry } from './uri.js'

/**
 * The explanation model behind `mt explain` and the webui graph route.
 *
 * The pipeline module is imported (top-level module code runs, exactly like `mt run`), but no
 * Runner/source/tool/target/lifecycle hook is started and no `.mt/runs/<runId>/` directory is
 * created. This module is pure with respect to streams: it never patches `process.stdout` (the CLI
 * does that around the call so `mt explain --json` stays parseable).
 */

export interface ExplainedStep {
  index: number
  type: PipelineStep['type']
  /** Human-readable name: tool/splitter name or the declared fork/batch name. */
  name?: string
  /** Name token used by Runner.nextStepId: `config.name ?? step.type`. */
  stepIdName: string
  /** Runtime step id template. `<seq>` is assigned by the Runner at run time. */
  stepIdPattern: string
  /** Runtime `step-done` event/log id template, when the step emits one. */
  eventStepId?: string
  /** Checkpoint node template for nested steps (fork/subflow/batch scope). */
  checkpointNode?: string
  description: string
  cardinality: string
  /** Present on tool steps: effective merged retry policy. */
  retry?: RetryPolicy
  /** Present on tool steps: effective merged error policy. */
  onError?: ErrorPolicy
  /** Present on valid tool steps: effective Runner.runTool concurrency. */
  concurrency?: number
  cacheable?: boolean
  idempotent?: boolean
  uri?: string
  /** Original `@alias` when the URI came from `mt.json` -> `uris`. */
  alias?: string
  aliasError?: string
  /** Present on source steps with a Source instance. */
  sourceLifestyle?: string
  /** Present on source steps with a Source instance; true when it implements resume(). */
  sourceResumable?: boolean
  /** Present on target steps with a Target instance; true when it implements checkpoint(). */
  targetDurableCheckpoint?: boolean
  /** Present on split steps: the splitter lookup key (`paragraphs://`, `#lines`, ...). */
  splitterType?: string
  /** Nested pipelines (fork/subflow/batch scope). */
  nested?: ExplainedPipeline[]
}

export interface ExplainedPipeline {
  id: string
  retry: RetryPolicy
  onError: ErrorPolicy
  /** Declared pipeline-scoped env defaults from defineProcess().config({ env }). */
  envDefaults?: Record<string, string>
  stepCount: number
  steps: ExplainedStep[]
}

export interface ExplainedRunnable {
  kind: 'pipeline' | 'process'
  id: string
  pipelineCount: number
  mode?: 'sync' | 'parallel'
  pipelines: ExplainedPipeline[]
}

export interface ExplainedRuntime {
  note: string
  runDir: string
  cacheDir: string
  files: Record<string, string>
  eventOrder: string[]
  states: string[]
  stateMachineNote: string
  eventTypes: string[]
  hooks: Record<string, string | undefined>
}

export interface PipelineExplanation {
  schemaVersion: 1
  command: 'mt explain'
  file: string
  project: { name: string; root: string }
  /** Declared mt.json LLM fallback; environment variables override it at run time. */
  llm?: {
    tool?: string
    model?: string
    note: string
  }
  defaults: {
    retry: RetryPolicy
    onError: ErrorPolicy
    concurrency: number
  }
  defaultsNote: string
  runnable: ExplainedRunnable
  runtime: ExplainedRuntime
  warnings: string[]
}

/** Build the explanation model for one pipeline file. */
export async function buildExplanation(
  pipelineFile: string,
  pipelineName: string | undefined,
  projectRoot: string,
  options?: LoadRunnableOptions,
): Promise<PipelineExplanation> {
  // Project-scoped mt.json filters resolve at definition time inside the pipeline module.
  await registerConfiguredFilters(projectRoot)
  const runnable = await loadRunnable(resolve(projectRoot, pipelineFile), pipelineName, options)
  const config = await readMtConfig(projectRoot)
  const settings = settingsOf(config)
  const defaults = effectiveDefaults(config)
  const warnings: string[] = []

  const explained: ExplainedRunnable = isProcess(runnable)
    ? {
        kind: 'process',
        id: runnable.id,
        pipelineCount: runnable.pipelines.length,
        mode: runnable.mode,
        pipelines: runnable.pipelines.map((pipeline) =>
          explainPipeline(pipeline, settings, defaults, warnings),
        ),
      }
    : {
        kind: 'pipeline',
        id: runnable.id,
        pipelineCount: 1,
        pipelines: [explainPipeline(runnable, settings, defaults, warnings)],
      }

  warnings.push(...duplicatePipelineIdWarnings(runnable))

  return {
    schemaVersion: 1,
    command: 'mt explain',
    file: relative(projectRoot, resolve(projectRoot, pipelineFile)),
    project: {
      name: config.project?.name ?? DEFAULT_MT_CONFIG.project.name,
      root: projectRoot,
    },
    llm: declaredLlm(settings),
    defaults,
    defaultsNote:
      'Lowest-priority fallbacks only: definePipeline() always supplies its own retry/onError, and step overrides win. Use each step policy for the effective value.',
    runnable: explained,
    runtime: {
      note: 'Explain only: no run id, state, logs, artifacts or cache entries are created.',
      runDir: '.mt/runs/<runId>/',
      cacheDir: '.mt/cache/<hash>.json',
      files: {
        'state.json': 'run state, checkpoint tree and source cursors (resume source of truth)',
        'context.json': 'frozen run context',
        'events.jsonl':
          'append-only run events; one JSON line per event: { type, ts, runId, stepId?, error? }',
        'run.log':
          'CLI lifecycle lines written by the DuplexLogger; a process child run may have none (step logs still exist)',
        'logs/<stepId>.log':
          'engine, tool, source and target logs per step; every character outside [A-Za-z0-9._-] in the step id becomes "_"',
        'dead-letter.jsonl': 'failed exchanges; only when onError = dead-letter',
        'artifacts/': 'tool/target intermediate outputs',
      },
      eventOrder: [
        'run-level events: state.json + context.json write → events.jsonl append → in-process listeners',
        'step-done: events.jsonl append → in-process listeners; the checkpoint persist is scheduled/coalesced',
      ],
      states: ['pending', 'running', 'paused', 'resumed', 'done', 'failed'],
      stateMachineNote:
        '`checkpoint` is a valid transition target but the current Runner never enters it.',
      eventTypes: ['started', 'step-done', 'paused', 'resumed', 'done', 'failed'],
      hooks: {
        start: config.scripts?.start,
        end: config.scripts?.end,
        error: config.scripts?.error,
        stop: config.scripts?.stop,
        exit: config.scripts?.exit,
      },
    },
    warnings,
  }
}

interface EffectiveDefaults {
  retry: RetryPolicy
  onError: ErrorPolicy
  concurrency: number
}

function settingsOf(config: Partial<MtConfig>): Settings {
  const settings: Settings = { ...(config.settings ?? {}) }
  if (config.uris) settings.uris = config.uris
  return settings
}

function declaredLlm(settings: Settings): NonNullable<PipelineExplanation['llm']> {
  const tool = declaredSetting(settings['llm.tool'])
  const model = declaredSetting(settings['llm.model'])
  return {
    ...(tool !== undefined ? { tool } : {}),
    ...(model !== undefined ? { model } : {}),
    note: 'Declared mt.json values only. Env MT_LLM_TOOL / MT_LLM_MODEL override them at run time; an unset tool falls back to `mock`.',
  }
}

function declaredSetting(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function effectiveDefaults(config: Partial<MtConfig>): EffectiveDefaults {
  const base = DEFAULT_MT_CONFIG.defaults
  return {
    retry: resolveRetryPolicy(undefined, undefined, withDefaultRetry(config.defaults?.retry)),
    onError: config.defaults?.onError ?? base.onError,
    concurrency: resolveConcurrency(config.defaults?.concurrency),
  }
}

/**
 * Mirror `loadGlobalContext()` without loading `.env` or the vault: `resolveRetry`
 * fills every unset field from DEFAULT_MT_CONFIG before `resolveRetryPolicy` validates.
 */
function withDefaultRetry(retry: PartialRetryPolicy | undefined): PartialRetryPolicy {
  const base = DEFAULT_MT_CONFIG.defaults.retry
  return {
    max: retry?.max ?? base.max,
    backoffMs: retry?.backoffMs ?? base.backoffMs,
    strategy: retry?.strategy ?? base.strategy,
    ...(retry?.maxBackoffMs !== undefined ? { maxBackoffMs: retry.maxBackoffMs } : {}),
  }
}

/** Same validation `loadGlobalContext()` applies to `defaults.concurrency`. */
function resolveConcurrency(value: number | undefined): number {
  const base = DEFAULT_MT_CONFIG.defaults.concurrency
  if (value === undefined) return base
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(
      `Invalid mt.json: defaults.concurrency must be a positive integer, got ${JSON.stringify(value)}`,
    )
  }
  return value
}

function explainPipeline(
  pipeline: Pipeline,
  settings: Settings,
  defaults: EffectiveDefaults,
  warnings: string[],
): ExplainedPipeline {
  if (!Array.isArray(pipeline.steps)) {
    warnings.push(
      `Pipeline '${pipeline.id}' has no steps array (legacy id-only pipeline); nothing can be explained`,
    )
  }
  const steps = Array.isArray(pipeline.steps) ? pipeline.steps : []
  return {
    id: pipeline.id,
    retry: resolveRetryPolicy(undefined, pipeline.retry, defaults.retry),
    onError: pipeline.onError ?? defaults.onError,
    ...(pipeline.envDefaults ? { envDefaults: maskEnvDefaults(pipeline.envDefaults) } : {}),
    stepCount: steps.length,
    steps: steps.map((step, index) =>
      explainStep(step, index + 1, pipeline, settings, defaults, warnings),
    ),
  }
}

function explainStep(
  step: PipelineStep,
  index: number,
  pipeline: Pipeline,
  settings: Settings,
  defaults: EffectiveDefaults,
  warnings: string[],
): ExplainedStep {
  const configuredName = stepConfigName(step)
  const stepIdName = configuredName ?? step.type
  const stepIdPattern = `${step.type}-${stepIdName}-<seq>`
  const base: ExplainedStep = {
    index,
    type: step.type,
    ...(configuredName !== undefined ? { name: configuredName } : {}),
    stepIdName,
    stepIdPattern,
    eventStepId: stepIdPattern,
    description: '',
    cardinality: '1 → 1',
  }

  switch (step.type) {
    case 'source': {
      const rawUri = String(step.config.uri ?? '')
      const expanded = expandUri(rawUri, settings, warnings)
      const source =
        (step.config.instance as Source<unknown> | undefined) ??
        resolveRegistered('source', expanded, stepIdPattern, warnings)
      return {
        ...base,
        uri: expanded.uri,
        alias: expanded.alias,
        aliasError: expanded.error,
        ...(source ? { sourceLifestyle: String(source.lifestyle) } : {}),
        ...(source ? { sourceResumable: typeof source.resume === 'function' } : {}),
        cardinality: '0 → N',
        description: `read from ${formatUri(expanded)}${
          source
            ? `; instance lifestyle ${source.lifestyle}${
                typeof source.resume === 'function' ? '; supports resume()' : '; replay-only'
              }`
            : '; resolved from the registry at run time'
        }`,
      }
    }
    case 'tool': {
      const tool = step.config.tool as Tool<unknown, unknown> | undefined
      if (!tool) {
        warnings.push(
          `Step ${index} (${stepIdPattern}): tool step has no tool instance; Runner passes the stream through unchanged and emits no step-done`,
        )
        return {
          ...base,
          eventStepId: undefined,
          cardinality: '1 → 1 (no-op)',
          description: 'invalid tool step: no tool instance',
        }
      }
      const name = tool.name
      const version = tool.version ? ` v${tool.version}` : ''
      const description = firstLine(tool?.description)
      const retry = resolveRetryPolicy(
        step.config.retry as PartialRetryPolicy | undefined,
        pipeline.retry,
        defaults.retry,
      )
      const onError =
        (step.config.onError as ErrorPolicy | undefined) ?? pipeline.onError ?? defaults.onError
      const concurrency = Number.parseInt(
        (step.config.concurrency as string | undefined) ?? defaults.concurrency.toString(),
        10,
      )
      return {
        ...base,
        name,
        description: `run ${name}${version}${description ? ` — ${description}` : ''}`,
        retry,
        onError,
        concurrency,
        cacheable: tool?.cacheable === true,
        idempotent: tool?.idempotent === true,
      }
    }
    case 'target': {
      const rawUri = String(step.config.uri ?? '')
      const expanded = expandUri(rawUri, settings, warnings)
      const target =
        (step.config.instance as Target<unknown> | undefined) ??
        resolveRegistered('target', expanded, stepIdPattern, warnings)
      return {
        ...base,
        uri: expanded.uri,
        alias: expanded.alias,
        aliasError: expanded.error,
        ...(target ? { targetDurableCheckpoint: typeof target.checkpoint === 'function' } : {}),
        cardinality: 'N → 0 (sink)',
        description: `write to ${formatUri(expanded)}${
          target
            ? typeof target.checkpoint === 'function'
              ? '; instance provides durable checkpoint() for crash-safe cursor clamping'
              : '; instance commits on close()'
            : '; resolved from the registry at run time; commits on close()'
        }`,
      }
    }
    case 'batch': {
      const declaredSize = effectiveBatchSize(step)
      const size = declaredSize ?? DEFAULT_BATCH_SIZE
      const sizeSource =
        declaredSize === undefined ? ' (size from env MT_BATCH_SIZE, default 5)' : ''
      const slide = step.config.slide === true
      const nested = step.config.pipeline as Pipeline | undefined
      return {
        ...base,
        checkpointNode: nested ? `${stepIdPattern}/batch-<n>` : undefined,
        cardinality: nested
          ? slide
            ? 'N → (N - size + 1) × size member emissions (N >= size; sliding windows repeat members; remainder dropped)'
            : 'N → N (members patched)'
          : slide
            ? 'N → N - size + 1 sliding windows (N >= size; remainder dropped)'
            : 'N → ceil(N / size) groups (remainder flushed)',
        description: nested
          ? `batch subflow ${batchSubflowUri(declaredSize, slide)} - run nested pipeline '${nested.id}' once per package and continue with the patched member stream${sizeSource}`
          : `group every ${size}${slide ? ' (sliding windows)' : ' (tumbling; flushes the remainder)'}; emit one batched Exchange per group${sizeSource}`,
        nested: nested ? [explainPipeline(nested, settings, defaults, warnings)] : undefined,
      }
    }
    case 'flatmap': {
      if (typeof step.config.fn !== 'function') {
        warnings.push(
          `Step ${index} (${stepIdPattern}): flatMap step has no callback; Runner throws when the stream is consumed`,
        )
        return {
          ...base,
          eventStepId: undefined,
          cardinality: '1 → N (invalid)',
          description: 'invalid flatMap step: callback is not a function',
        }
      }
      return {
        ...base,
        cardinality: '1 → N',
        description: `fan out 1 → N using callback ${callbackName(step.config.fn)}; children get '<parentId>.<n>' ids and meta.parentId`,
      }
    }
    case 'split': {
      const splitter = step.config.splitter as Splitter<unknown> | undefined
      const splitterType = String(step.config.splitterType ?? '')
      if (!splitter) {
        warnings.push(
          `Step ${index} (${stepIdPattern}): split step has no splitter instance; Runner throws when the stream is consumed`,
        )
      }
      const displayName = splitter?.name ?? (splitterType || '<missing>')
      return {
        ...base,
        ...(!splitter ? { eventStepId: undefined } : {}),
        name: splitter?.name,
        splitterType: splitterType || undefined,
        cardinality: '1 → N',
        description: `fan out 1 → N with splitter '${displayName}'${
          splitterType ? ` (${splitterType})` : ''
        }`,
      }
    }
    case 'tap': {
      if (typeof step.config.fn !== 'function') {
        warnings.push(
          `Step ${index} (${stepIdPattern}): tap step has no callback; Runner throws when the stream is consumed`,
        )
        return {
          ...base,
          eventStepId: undefined,
          description: 'invalid tap step: callback is not a function',
        }
      }
      return {
        ...base,
        description: `observe each Exchange with ${callbackName(step.config.fn)}; the stream passes through unchanged`,
      }
    }
    case 'fork': {
      const parallel = step.config.parallel === true && Array.isArray(step.config.pipelines)
      const branches = parallel ? (step.config.pipelines as Pipeline[]) : []
      const child = step.config.pipeline as Pipeline | undefined
      const nested = parallel ? branches : child ? [child] : []
      if (!parallel && !child) {
        warnings.push(
          `Step ${index} (${stepIdPattern}): fork step has neither a child pipeline nor a parallel branch array; Runner throws at run time`,
        )
      }
      return {
        ...base,
        ...(!parallel && !child ? { eventStepId: undefined } : {}),
        checkpointNode:
          parallel && branches.length > 0
            ? `${stepIdPattern}/fork-<parent>/branch-<branch>`
            : child
              ? `${stepIdPattern}/fork-<n>`
              : undefined,
        cardinality: parallel
          ? `1 → sum of ${branches.length} branch outputs (each branch may emit 0..M; declaration-order merge)`
          : '1 → child output',
        description: parallel
          ? `run ${branches.length} branches per envelope concurrently (isolated clone per branch; declaration-order merge; a failure fails the run after all settle)`
          : `run nested pipeline '${child?.id ?? '<unknown>'}' once per envelope, sequentially; outputs merge back in arrival order`,
        nested: nested.map((p) => explainPipeline(p, settings, defaults, warnings)),
      }
    }
    case 'subflow': {
      const child = step.config.pipeline as Pipeline | undefined
      const selfContained = child?.steps.some((s) => s.type === 'source') ?? false
      if (!child) {
        warnings.push(
          `Step ${index} (${stepIdPattern}): subflow step has no child pipeline; Runner throws at run time`,
        )
      }
      return {
        ...base,
        ...(!child ? { eventStepId: undefined } : {}),
        checkpointNode: child ? `${stepIdPattern}/subflow` : undefined,
        cardinality: selfContained ? 'N → N (nested side effects)' : 'depends on nested steps',
        description: child
          ? selfContained
            ? `run self-contained nested pipeline '${child.id}' after the upstream drains; its output is drained and discarded, so the parent stream continues unchanged`
            : `splice inline nested pipeline '${child.id}' into the current stream`
          : 'invalid subflow step',
        nested: child ? [explainPipeline(child, settings, defaults, warnings)] : undefined,
      }
    }
    default:
      return base
  }
}

/**
 * Runner.nextStepId uses `config.name ?? step.type`. An empty string is still a
 * declared name, so it must not be replaced by the fallback here either.
 */
function stepConfigName(step: PipelineStep): string | undefined {
  const name = step.config.name
  return name === undefined || name === null ? undefined : String(name)
}

/**
 * Declared batch size: `undefined` when the step has none (bare `batch://` defers to
 * MT_BATCH_SIZE at run time). Invalid hand-built values still fall back to 1, matching
 * Runner.groupStream.
 */
function effectiveBatchSize(step: PipelineStep): number | undefined {
  if (step.config.size === undefined || step.config.size === null) return undefined
  const size = Number(step.config.size)
  return Number.isFinite(size) && size > 0 ? Math.floor(size) : 1
}

/**
 * The batch subflow form as a reader writes it: `.subflow('batch://slide?size=5', pipe)`,
 * or `.subflow('batch://slide', pipe)` when the size is deferred to MT_BATCH_SIZE.
 */
function batchSubflowUri(size: number | undefined, slide: boolean): string {
  const query = size === undefined ? '' : `?size=${size}`
  return `.subflow('batch://${slide ? 'slide' : ''}${query}', pipe)`
}

/**
 * Warn once per id shared by two or more *distinct* Pipeline objects.
 *
 * Object identity matters: reusing one Pipeline instance in several places (a common
 * ladder pattern) is fine — the same object simply gets explained twice. Only separate
 * declarations that end up with the same id make `resume`/`inspect` ambiguous.
 */
function duplicatePipelineIdWarnings(runnable: Pipeline | Process): string[] {
  const roots = isProcess(runnable) ? runnable.pipelines : [runnable]
  const byId = new Map<string, Pipeline[]>()
  const seen = new Set<Pipeline>()

  const visit = (pipeline: Pipeline): void => {
    if (seen.has(pipeline)) return
    seen.add(pipeline)
    const sameId = byId.get(pipeline.id) ?? []
    sameId.push(pipeline)
    byId.set(pipeline.id, sameId)
    for (const step of pipeline.steps ?? []) {
      const child = step.config.pipeline as Pipeline | undefined
      if (child) visit(child)
      const branches = step.config.pipelines as Pipeline[] | undefined
      if (Array.isArray(branches)) for (const branch of branches) visit(branch)
    }
  }
  for (const pipeline of roots) visit(pipeline)

  return [...byId.entries()]
    .filter(([, pipelines]) => pipelines.length > 1)
    .map(
      ([id, pipelines]) =>
        `${pipelines.length} distinct pipelines share id '${id}' (often because bare definePipeline() defaults to the file name); mt resume/inspect identify a run by pipeline id — give them explicit unique ids`,
    )
}

function expandUri(
  raw: string,
  settings: Settings,
  warnings: string[],
): { uri: string; alias?: string; error?: string } {
  try {
    const uri = registry.expandAliases(raw, settings)
    return uri === raw ? { uri } : { uri, alias: raw }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    warnings.push(message)
    return { uri: raw, alias: raw.startsWith('@') ? raw : undefined, error: message }
  }
}

/**
 * Resolve a URI string through the registry (no I/O at construction) so the explanation can
 * report `lifestyle`/`resume()`/`checkpoint()` instead of only saying "resolved at run time".
 * Resolution failures become warnings: the same URI would fail `mt run` too.
 */
function resolveRegistered<T extends Source<unknown> | Target<unknown>>(
  kind: 'source' | 'target',
  expanded: { uri: string; alias?: string; error?: string },
  stepId: string,
  warnings: string[],
): T | undefined {
  if (!expanded.uri || expanded.error) return undefined
  try {
    return (
      kind === 'source'
        ? registry.resolveSource(expanded.uri)
        : registry.resolveTarget(expanded.uri)
    ) as T
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    warnings.push(
      `Step ${stepId}: ${kind} URI ${formatUri(expanded)} cannot be resolved now — ${message}`,
    )
    return undefined
  }
}

function formatUri(expanded: { uri: string; alias?: string; error?: string }): string {
  if (expanded.error) return `\`${expanded.uri}\` (alias unresolved: ${expanded.error})`
  if (expanded.alias) return `\`${expanded.uri}\` (${expanded.alias})`
  return `\`${expanded.uri}\``
}

function firstLine(value: string | undefined): string | undefined {
  if (!value) return undefined
  return value
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0)
}

function callbackName(value: unknown): string {
  if (typeof value === 'function' && value.name) return `\`${value.name}\``
  return '<anonymous>'
}

const CREDENTIAL_PATTERN = /(?:key|token|secret|password|passwd|credential|auth)/i

/**
 * Copy env defaults with credential-looking values masked, in Markdown and JSON alike.
 * A key or value that looks like a credential keeps its name and loses its value.
 */
function maskEnvDefaults(envDefaults: Record<string, string>): Record<string, string> {
  const masked: Record<string, string> = {}
  for (const [key, value] of Object.entries(envDefaults)) {
    masked[key] = CREDENTIAL_PATTERN.test(key) || CREDENTIAL_PATTERN.test(value) ? '***' : value
  }
  return masked
}
