import { annotationsOf } from '../annotation.js'
import { DEFAULT_BATCH_SIZE } from '../constants.js'
import type { ErrorPolicy } from '../contexts.js'
import { resolveRetryPolicy } from '../engine/retry.js'
import type { PartialRetryPolicy } from '../engine/retry.js'
import { resolveFilter } from '../filters.js'
import type {
  Filter,
  FilterParams,
  FilterRef,
  Pipeline,
  PipelineStep,
  Settings,
  Source,
  Splitter,
  Target,
  Tool,
  ToolArg,
} from '../types.js'
import { registry } from '../uri.js'
import { type EffectiveDefaults, maskEnvDefaults } from './settings.js'
import type { AnnotationInfo, ExplainedPipeline, ExplainedStep } from './types.js'

/** Per-build memo so a ladder DAG (one stage reused by several parents) is explained once. */
export interface ExplainContext {
  memo: WeakMap<Pipeline, ExplainedPipeline>
  visiting: Set<Pipeline>
  /** Project-scoped filters from `GlobalContext.filters`, used for pending refs. */
  filters?: Readonly<Record<string, Filter>>
}

/** Fresh context; `buildExplanation` reuses one for every pipeline of the same runnable. */
export function createExplainContext(filters?: Readonly<Record<string, Filter>>): ExplainContext {
  return { memo: new WeakMap(), visiting: new Set(), ...(filters === undefined ? {} : { filters }) }
}

export function explainPipeline(
  pipeline: Pipeline,
  settings: Settings,
  defaults: EffectiveDefaults,
  warnings: string[],
  context: ExplainContext = createExplainContext(),
): ExplainedPipeline {
  const memoized = context.memo.get(pipeline)
  if (memoized) return memoized
  const retry = resolveRetryPolicy(undefined, pipeline.retry, defaults.retry)
  const onError = pipeline.onError ?? defaults.onError
  if (context.visiting.has(pipeline)) {
    warnings.push(
      `Pipeline '${pipeline.id}' references itself through a nested step; the recursive branch is shown without its steps`,
    )
    return {
      id: pipeline.id,
      retry,
      onError,
      ...(pipeline.envDefaults ? { envDefaults: maskEnvDefaults(pipeline.envDefaults) } : {}),
      stepCount: Array.isArray(pipeline.steps) ? pipeline.steps.length : 0,
      steps: [],
    }
  }
  if (!Array.isArray(pipeline.steps)) {
    warnings.push(
      `Pipeline '${pipeline.id}' has no steps array (legacy id-only pipeline); nothing can be explained`,
    )
  }
  const steps = Array.isArray(pipeline.steps) ? pipeline.steps : []
  context.visiting.add(pipeline)
  try {
    const explained: ExplainedPipeline = {
      id: pipeline.id,
      retry,
      onError,
      ...(pipeline.envDefaults ? { envDefaults: maskEnvDefaults(pipeline.envDefaults) } : {}),
      stepCount: steps.length,
      steps: steps.map((step, index) =>
        explainStep(step, index + 1, pipeline, settings, defaults, warnings, context),
      ),
    }
    context.memo.set(pipeline, explained)
    return explained
  } finally {
    context.visiting.delete(pipeline)
  }
}

function explainStep(
  step: PipelineStep,
  index: number,
  pipeline: Pipeline,
  settings: Settings,
  defaults: EffectiveDefaults,
  warnings: string[],
  context: ExplainContext,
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
    ...(step.loc ? { loc: { ...step.loc } } : {}),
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
        ...runtimeMetadata(tool),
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
        ...(declaredSize !== undefined ? { size: declaredSize } : {}),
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
        nested: nested
          ? [explainPipeline(nested, settings, defaults, warnings, context)]
          : undefined,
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
      const child = step.config.pipeline as Pipeline | undefined
      if (!splitter) {
        warnings.push(
          `Step ${index} (${stepIdPattern}): split step has no splitter instance; Runner throws when the stream is consumed`,
        )
      }
      if (!child) {
        warnings.push(
          `Step ${index} (${stepIdPattern}): split step has no nested pipeline; Runner throws when the stream is consumed`,
        )
      }
      const displayName = splitter?.name ?? (splitterType || '<missing>')
      return {
        ...base,
        ...(!splitter || !child ? { eventStepId: undefined } : {}),
        name: splitter?.name,
        splitterType: splitterType || undefined,
        checkpointNode: child ? `${stepIdPattern}/split-branch` : undefined,
        cardinality: '1 → N (parent stream preserved)',
        description: `fan out 1 → N with splitter '${displayName}'${
          splitterType ? ` (${splitterType})` : ''
        }${
          child
            ? `; run nested pipeline '${child.id}' once as a synchronous side branch — the parent stream passes through unchanged`
            : ''
        }`,
        nested: child ? [explainPipeline(child, settings, defaults, warnings, context)] : undefined,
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
        ...(parallel ? { parallel: true as const, parallelNote: 'branches run in parallel' } : {}),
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
        nested: nested.map((p) => explainPipeline(p, settings, defaults, warnings, context)),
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
        nested: child ? [explainPipeline(child, settings, defaults, warnings, context)] : undefined,
      }
    }
    case 'filter': {
      const config = step.config as {
        uri?: string
        ref?: FilterRef
        predicate?: unknown
      }
      const ref = config.ref
      const resolved =
        ref?.kind === 'filter'
          ? { filter: ref.filter, params: ref.params }
          : ref?.kind === 'pending'
            ? tryResolvePendingFilter(ref.uri, context.filters)
            : undefined
      if (resolved) {
        return {
          ...base,
          ...runtimeMetadata(resolved.filter),
          description: filterStepDescription(resolved.filter, resolved.params),
        }
      }
      if (ref?.kind === 'pending') {
        return {
          ...base,
          description: `keep exchanges matching filter \`${ref.uri}\`; the filter URI resolves at step initialization (a project declaration may register it)`,
        }
      }
      if (typeof config.predicate === 'function') {
        return {
          ...base,
          description: `keep exchanges where inline predicate ${callbackName(config.predicate)} returns true (drops otherwise)`,
        }
      }
      return base
    }
    default:
      return base
  }
}

/**
 * Registry filter description in the tool style (`run <name> — <first line>`): keep/drop
 * semantics, the filter's own first-line description when present, and the coerced params.
 */
function filterStepDescription(filter: Filter, params: FilterParams): string {
  const description = firstLine(filter.description)
  const paramEntries = Object.entries(params)
  const paramText = paramEntries.length > 0 ? `; params ${JSON.stringify(params)}` : ''
  return `keep exchanges matching filter '${filter.name}'${
    description ? ` — ${description}` : ''
  }${paramText}`
}

/**
 * A `pending` ref may be a project `mt.json` declaration; explain it like a resolved filter
 * when the project scope or code registry knows the name. Resolution failures are silent
 * here — the URI is retried at step init.
 */
function tryResolvePendingFilter(
  uri: string,
  filters?: Readonly<Record<string, Filter>>,
): { filter: Filter; params: FilterParams } | undefined {
  try {
    const resolved = resolveFilter(uri, undefined, filters)
    return { filter: resolved.filter, params: resolved.params }
  } catch {
    return undefined
  }
}

/** Declared tool/filter metadata copied onto the explanation; absent values stay absent. */
function runtimeMetadata(target: unknown): Pick<ExplainedStep, 'version' | 'args' | 'annotations'> {
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) return {}
  const record = target as { version?: unknown; args?: unknown }
  const version = typeof record.version === 'string' && record.version ? record.version : undefined
  const args = Array.isArray(record.args) ? (record.args as readonly ToolArg[]) : undefined
  const annotations = annotationsInfo(target)
  return {
    ...(version !== undefined ? { version } : {}),
    ...(args !== undefined ? { args } : {}),
    ...(annotations !== undefined ? { annotations } : {}),
  }
}

/** Decode runtime annotations without filtering by kind; categories have no single id. */
function annotationsInfo(target: object): readonly AnnotationInfo[] | undefined {
  const annotations = annotationsOf(target)
  if (annotations.length === 0) return undefined
  return annotations.map((annotation) => {
    const id = 'id' in annotation ? annotation.id : annotation.categories.join(',')
    return {
      kind: annotation.kind,
      id,
      ...(annotation.name !== undefined ? { name: annotation.name } : {}),
      ...(annotation.description !== undefined ? { description: annotation.description } : {}),
    }
  })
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

export function expandUri(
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
