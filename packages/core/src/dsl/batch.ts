import { DEFAULT_BATCH_SIZE } from '../constants.js'
import type { BatchOptions, Pipeline } from '../types.js'
import { registry } from '../uri.js'
import { isPipeline, withSteps } from './pipeline-utils.js'

/** Batch modes accepted as the `batch://` authority segment. */
const BATCH_MODES = new Set(['', 'tumbling', 'slide', 'members'])

/** Query keys accepted by `batch://...` (`batchSize` is the documented alias of `size`). */
const BATCH_QUERY_KEYS = new Set(['size', 'batchSize', 'slide'])

/** `batch://` views that stay child-internal; `members` is also a subflow-source shorthand. */
export const BATCH_CHILD_ONLY_VIEWS = new Set(['group', 'return'])

/** Definition-time label of the batch form, used in every error message. */
export function batchOp(uri: string): string {
  return `.subflow('${uri}', pipeline)`
}

/**
 * Parse the batch subflow URI `batch://[tumbling|slide|members][?size=N][&slide=true|false]`
 * into its package options. `batchSize` is accepted as an alias of `size`; an explicit
 * `?slide=` wins over the mode segment. `members` is the per-member child shorthand.
 *
 * Everything is validated here, at pipeline-definition time: an unknown mode segment, an
 * unknown query key, a non-positive/non-integer size or a non-boolean slide throws
 * (`TypeError` for grammar, `RangeError` for the size) with a message naming the URI form.
 */
export function parseBatchUri(uri: string): Required<BatchOptions> {
  const op = batchOp(uri)
  const parsed = registry.parse(uri)
  const mode = `${parsed.host}${parsed.path}`
  if (!BATCH_MODES.has(mode)) {
    throw new TypeError(
      `${op}: unknown batch mode '${mode}' — use 'batch://', 'batch://tumbling', 'batch://slide' or 'batch://members'`,
    )
  }
  for (const key of Object.keys(parsed.query)) {
    if (!BATCH_QUERY_KEYS.has(key)) {
      throw new TypeError(
        `${op}: unknown query parameter '${key}' — allowed: size, batchSize, slide`,
      )
    }
  }
  const rawSize = parsed.query.size ?? parsed.query.batchSize
  const size = rawSize === undefined ? DEFAULT_BATCH_SIZE : Number(rawSize)
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`${op}: size must be a positive integer, got ${rawSize ?? String(size)}`)
  }
  let slide = mode === 'slide'
  const rawSlide = parsed.query.slide
  if (rawSlide !== undefined) {
    if (rawSlide !== 'true' && rawSlide !== 'false') {
      throw new TypeError(`${op}: slide must be 'true' or 'false', got '${rawSlide}'`)
    }
    slide = rawSlide === 'true'
  }
  return { size, slide }
}

/**
 * Definition-time guard for a batch child pipeline: it must be a real pipeline and must not
 * declare a source of its own — it receives the package envelope from the parent stream.
 * The only exception is the advanced child-side `batch://` views (`batch://group`,
 * `batch://members`, multi-stage `.from('batch://members')` chains), which read the package
 * or its members from the scope.
 */
export function assertBatchPipeline(op: string, pipeline: unknown): asserts pipeline is Pipeline {
  if (!isPipeline(pipeline)) {
    throw new TypeError(`${op}: pipeline must be an object with a string id and a steps array`)
  }
  for (const step of pipeline.steps) {
    if (step.type !== 'source') continue
    const uri = String((step.config as { uri?: unknown }).uri ?? '')
    let scheme = ''
    try {
      scheme = registry.parse(uri).scheme
    } catch {
      scheme = ''
    }
    if (scheme !== 'batch') {
      throw new TypeError(
        `${op}: pipeline '${pipeline.id}' must not declare its own source ('${uri}') — it receives the package from the parent stream; only batch:// views are allowed inside it`,
      )
    }
  }
}

/**
 * A batch child without its own target gets a `batch://return` target injected: the package
 * has to be handed back to the scope so its members continue patched. The URI resolves at run
 * time (the waypoints are registered by `@mt/waypoint`), so defining a pipeline never
 * requires the `batch://` views to be registered.
 */
export function withBatchReturn(pipeline: Pipeline): Pipeline {
  if (pipeline.steps.some((step) => step.type === 'target')) return pipeline
  return withSteps(pipeline, [
    ...pipeline.steps,
    { type: 'target', config: { uri: 'batch://return' } },
  ])
}

/**
 * `.subflow('batch://members', pipe)` is shorthand for a member child: a source-less child
 * gets the scope's member view prepended. A child that already declares a `batch://` source
 * must declare the same view; `group`/`return` stay child-only in the subflow source position.
 */
export function withBatchMemberSource(op: string, pipeline: Pipeline, view: string): Pipeline {
  if (view !== 'members') return pipeline
  const declared = pipeline.steps.find((step) => step.type === 'source')
  if (!declared) {
    return withSteps(pipeline, [
      { type: 'source', config: { uri: 'batch://members' } },
      ...pipeline.steps,
    ])
  }
  const uri = String((declared.config as { uri?: unknown }).uri ?? '')
  let declaredView = ''
  try {
    const parsed = registry.parse(uri)
    declaredView = `${parsed.host}${parsed.path}`
  } catch {
    declaredView = ''
  }
  if (declaredView !== 'members') {
    throw new TypeError(
      `${op}: child '${pipeline.id}' starts from '${uri}', but the subflow source is 'batch://members' — use a source-less child or .from('batch://members')`,
    )
  }
  return pipeline
}
