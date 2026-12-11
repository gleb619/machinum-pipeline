/**
 * Slot templates — definition-time interpreter that runs a host pipeline inside a
 * template pipeline (see `docs/plans/slot-scheme.md` §3).
 *
 * A template marks its endpoints as holes with a `?slot=<name>` query param (or a bare
 * `slot://?slot=<name>` pass-through hole). `applyTemplate(host, template)` fills each
 * hole with the host's real endpoint and returns an ordinary `Pipeline`.
 */

import { SLOT_HOLE_SCHEME } from './constants.js'
import { RAW_PIPELINE, isPipeline } from './dsl/pipeline-utils.js'
import type { Pipeline, PipelineInterceptor, PipelineStep, RetryPolicy } from './types.js'
import { registry } from './uri.js'

/** Slot name used when a hole or a host endpoint does not select one. */
export const DEFAULT_SLOT = 'main'

export interface SlotTemplateOptions {
  /** Slot name for holes/endpoints that omit `?slot=` (default `'main'`). */
  defaultSlot?: string
}

interface Hole {
  /** `slot://` hole: the host URI replaces it as-is, no `inner` param. */
  readonly bare: boolean
  readonly slot: string
  /** The template endpoint URI, used verbatim for non-bare holes. */
  readonly uri: string
}

type RawCapable = Pipeline & { [RAW_PIPELINE]?: () => Pipeline }

/**
 * The builder-side view of a pipeline used as a template: its own templates are applied,
 * but the "slot:// without a template" guard is skipped (a template legitimately has holes).
 */
function templateView(pipeline: Pipeline): Pipeline {
  const raw = (pipeline as RawCapable)[RAW_PIPELINE]
  return typeof raw === 'function' ? raw.call(pipeline) : pipeline
}

/**
 * Remove a `?slot=<name>` query param from a host endpoint, keeping the rest of the URI
 * verbatim (the endpoint may be an `@alias`, which has no parseable scheme).
 */
export function stripSlotParam(uri: string): { uri: string; slot?: string } {
  const hashIndex = uri.indexOf('#')
  const fragment = hashIndex === -1 ? '' : uri.slice(hashIndex)
  const base = hashIndex === -1 ? uri : uri.slice(0, hashIndex)
  const queryIndex = base.indexOf('?')
  if (queryIndex === -1) return { uri }

  const head = base.slice(0, queryIndex)
  const kept: string[] = []
  let slot: string | undefined
  for (const part of base.slice(queryIndex + 1).split('&')) {
    if (!part) continue
    const eqIndex = part.indexOf('=')
    const rawKey = eqIndex === -1 ? part : part.slice(0, eqIndex)
    const key = safeDecode(rawKey)
    if (key !== 'slot') {
      kept.push(part)
      continue
    }
    slot = eqIndex === -1 ? '' : safeDecode(part.slice(eqIndex + 1))
  }
  if (slot === undefined) return { uri }
  const query = kept.join('&')
  return { uri: `${head}${query ? `?${query}` : ''}${fragment}`, slot }
}

/**
 * Append the reserved `inner=<encoded real endpoint>` param to a template URI. A stale
 * `inner` param is replaced, never duplicated.
 */
function withInner(uri: string, inner: string): string {
  const hashIndex = uri.indexOf('#')
  const fragment = hashIndex === -1 ? '' : uri.slice(hashIndex)
  const base = hashIndex === -1 ? uri : uri.slice(0, hashIndex)
  const queryIndex = base.indexOf('?')
  const head = queryIndex === -1 ? base : base.slice(0, queryIndex)
  const parts =
    queryIndex === -1
      ? []
      : base
          .slice(queryIndex + 1)
          .split('&')
          .filter((part) => part && safeDecode(part.split('=')[0] ?? '') !== 'inner')
  parts.push(`inner=${encodeURIComponent(inner)}`)
  return `${head}?${parts.join('&')}${fragment}`
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Read the slot hole a template endpoint declares, if any. */
function readHole(
  op: string,
  template: Pipeline,
  role: 'source' | 'target',
  step: PipelineStep | undefined,
  defaultSlot: string,
): Hole | undefined {
  const uri = step?.config.uri
  if (typeof uri !== 'string') return undefined

  if (uri.startsWith(SLOT_HOLE_SCHEME)) {
    const parsed = registry.parse(uri)
    if (parsed.host !== '' || parsed.path !== '' || parsed.fragment !== '') {
      throw new TypeError(
        `${op}: template '${template.id}' has a non-bare ${role} hole '${uri}' — slot:// holes take no host/path/fragment, only ?slot=<name>`,
      )
    }
    const extra = Object.keys(parsed.query).filter((key) => key !== 'slot')
    if (extra.length > 0) {
      throw new TypeError(
        `${op}: template '${template.id}' ${role} hole '${uri}' only accepts ?slot=<name> — ` +
          `found ${extra.map((key) => `'${key}'`).join(', ')}`,
      )
    }
    return { bare: true, slot: parsed.query.slot || defaultSlot, uri }
  }

  const { slot } = stripSlotParam(uri)
  if (slot === undefined) return undefined
  return { bare: false, slot: slot || defaultSlot, uri }
}

/**
 * Fill one declared hole with the host's real endpoint. Returns the replacement step
 * config; throws when the host endpoint belongs to a different slot or is missing.
 */
function fillHole(
  op: string,
  host: Pipeline,
  template: Pipeline,
  role: 'source' | 'target',
  hole: Hole,
  hostStep: PipelineStep | undefined,
  defaultSlot: string,
): Record<string, unknown> {
  const uri = hostStep?.config.uri
  if (typeof uri !== 'string') {
    throw new TypeError(
      `${op}: host pipeline '${host.id}' has no ${role} for slot '${hole.slot}' ` +
        `declared by template '${template.id}'`,
    )
  }
  if (uri.startsWith(SLOT_HOLE_SCHEME)) {
    throw new TypeError(
      `${op}: host pipeline '${host.id}' ${role} '${uri}' is a slot:// hole — only templates declare holes`,
    )
  }

  const { uri: realUri, slot } = stripSlotParam(uri)
  const hostSlot = slot || defaultSlot
  if (hostSlot !== hole.slot) {
    throw new TypeError(
      `${op}: template '${template.id}' declares a ${role} slot '${hole.slot}' but host ` +
        `'${host.id}' has a ${role} for slot '${hostSlot}' — template slots: '${hole.slot}', ` +
        `host slots: '${hostSlot}'; select the slot with ?slot=<name> on the host endpoint`,
    )
  }

  if (hole.bare) {
    const config: Record<string, unknown> = { uri: realUri }
    if (hostStep?.config.instance !== undefined) config.instance = hostStep.config.instance
    return config
  }
  return { uri: withInner(hole.uri, realUri) }
}

function noHoleError(op: string, id: string): TypeError {
  return new TypeError(
    `${op}: template '${id}' declares no slot hole — add ?slot=<name> to its .from()/.to() URI, or use a bare slot://?slot=<name> hole`,
  )
}

/** True when the host endpoint for `role` is a real URI belonging to `slot`. */
function hostEndpointSlotMatches(
  steps: readonly PipelineStep[],
  role: 'source' | 'target',
  slot: string,
  defaultSlot: string,
): boolean {
  const step = steps.find((candidate) => candidate.type === role)
  const uri = step?.config.uri
  if (typeof uri !== 'string' || uri.startsWith(SLOT_HOLE_SCHEME)) return false
  const { slot: selected } = stripSlotParam(uri)
  return (selected || defaultSlot) === slot
}

/** Steps a template contributes between its endpoints (its "tail"). */
function templateTail(steps: readonly PipelineStep[]): PipelineStep[] {
  const sourceIndex = steps.findIndex((step) => step.type === 'source')
  const targetIndex = steps.findIndex((step) => step.type === 'target')
  const start = sourceIndex >= 0 ? sourceIndex + 1 : 0
  const end = targetIndex >= start ? targetIndex : steps.length
  return steps.slice(start, end)
}

interface SubflowTarget {
  readonly index: number
  readonly child: Pipeline
  readonly childTargetIndex: number
}

/** The child owning the target of a host whose last root step is a subflow/batch step. */
function subflowTarget(
  steps: readonly PipelineStep[],
  targetHole: Hole,
  defaultSlot: string,
): SubflowTarget | undefined {
  const index = steps.length - 1
  const step = steps[index]
  if (!step || (step.type !== 'subflow' && step.type !== 'batch')) return undefined
  const child = step.config.pipeline
  if (!isPipeline(child)) return undefined
  const childTargetIndex = child.steps.findIndex((candidate) => candidate.type === 'target')
  if (child.steps[childTargetIndex]?.config.uri === 'batch://return') return undefined
  if (!hostEndpointSlotMatches(child.steps, 'target', targetHole.slot, defaultSlot))
    return undefined
  return { index, child, childTargetIndex }
}

function bindSubflowTarget(
  op: string,
  child: Pipeline,
  template: Pipeline,
  hole: Hole,
  targetIndex: number,
  defaultSlot: string,
): Pipeline {
  const targetStep: PipelineStep = {
    type: 'target',
    config: fillHole(op, child, template, 'target', hole, child.steps[targetIndex], defaultSlot),
  }
  const steps: PipelineStep[] = [
    ...child.steps.slice(0, targetIndex),
    ...templateTail(template.steps),
    targetStep,
    ...child.steps.slice(targetIndex + 1),
  ]
  const interceptors: PipelineInterceptor[] = [
    ...(template.interceptors ?? []),
    ...(child.interceptors ?? []),
  ]
  return {
    id: child.id,
    retry: child.retry,
    onError: child.onError,
    steps,
    interceptors: interceptors.length > 0 ? interceptors : undefined,
    envDefaults: child.envDefaults,
  }
}

/**
 * Run `host` inside `template` — pure and definition-time.
 *
 * - The template's `.from`/`.to` holes (`?slot=<name>` or bare `slot://?slot=<name>`) are
 *   filled with the host's real source/target (the `?slot=` selector is stripped).
 * - A non-bare hole becomes the template URI plus the reserved `inner=<encoded host URI>`
 *   param; a bare `slot://` hole becomes the host URI itself.
 * - Template tail steps are spliced immediately before the host's root target.
 * - A host with no root target whose last root step is a `subflow`/`batch` step binds the
 *   child's target instead: the child gets the tail before its target and the template
 *   interceptors first; the host's own source is kept (the source hole is not applied).
 * - Template `before`/`after`/`around` interceptors are prepended to the host's.
 * - The host's `id`, `retry` and `onError` win.
 */
export function applyTemplate(
  host: Pipeline,
  template: Pipeline,
  options: SlotTemplateOptions = {},
): Pipeline {
  const op = 'applyTemplate'
  if (!isPipeline(host)) {
    throw new TypeError(`${op}: host must be an object with a string id and a steps array`)
  }
  // Read the template through its unguarded view: a template builder with bare `slot://`
  // holes and no templates of its own is legitimate and must not trip the orphan guard.
  const view = typeof template === 'object' && template !== null ? templateView(template) : template
  if (!isPipeline(view)) {
    throw new TypeError(`${op}: template must be an object with a string id and a steps array`)
  }
  const defaultSlot = options.defaultSlot ?? DEFAULT_SLOT
  const templateSteps = view.steps

  const templateSourceIndex = templateSteps.findIndex((step) => step.type === 'source')
  const templateTargetIndex = templateSteps.findIndex((step) => step.type === 'target')
  const sourceHole = readHole(op, view, 'source', templateSteps[templateSourceIndex], defaultSlot)
  const targetHole = readHole(op, view, 'target', templateSteps[templateTargetIndex], defaultSlot)
  if (!sourceHole && !targetHole) {
    throw noHoleError(op, view.id)
  }

  const hostSteps = host.steps
  const hostSourceIndex = hostSteps.findIndex((step) => step.type === 'source')
  const hostTargetIndex = hostSteps.findIndex((step) => step.type === 'target')

  const subflow =
    targetHole && hostTargetIndex < 0
      ? subflowTarget(hostSteps, targetHole, defaultSlot)
      : undefined
  if (subflow && targetHole) {
    const child = bindSubflowTarget(
      op,
      subflow.child,
      view,
      targetHole,
      subflow.childTargetIndex,
      defaultSlot,
    )
    const steps = hostSteps.map((step, index) =>
      index === subflow.index ? { ...step, config: { ...step.config, pipeline: child } } : step,
    )
    return {
      id: host.id,
      retry: host.retry,
      onError: host.onError,
      steps,
      interceptors: host.interceptors,
      envDefaults: host.envDefaults,
    }
  }

  const sourceStep: PipelineStep | undefined = sourceHole
    ? {
        type: 'source',
        config: fillHole(
          op,
          host,
          view,
          'source',
          sourceHole,
          hostSteps[hostSourceIndex],
          defaultSlot,
        ),
      }
    : hostSteps[hostSourceIndex]
  const targetStep: PipelineStep | undefined = targetHole
    ? {
        type: 'target',
        config: fillHole(
          op,
          host,
          view,
          'target',
          targetHole,
          hostSteps[hostTargetIndex],
          defaultSlot,
        ),
      }
    : hostSteps[hostTargetIndex]

  const midStart = hostSourceIndex >= 0 ? hostSourceIndex + 1 : 0
  const midEnd = hostTargetIndex >= midStart ? hostTargetIndex : hostSteps.length

  const steps: PipelineStep[] = []
  if (hostSourceIndex > 0) steps.push(...hostSteps.slice(0, hostSourceIndex))
  if (sourceStep) steps.push(sourceStep)
  steps.push(...hostSteps.slice(midStart, midEnd))
  steps.push(...templateTail(templateSteps))
  if (targetStep) steps.push(targetStep)
  if (hostTargetIndex >= 0) steps.push(...hostSteps.slice(hostTargetIndex + 1))

  const interceptors: PipelineInterceptor[] = [
    ...(view.interceptors ?? []),
    ...(host.interceptors ?? []),
  ]

  return {
    id: host.id,
    retry: host.retry,
    onError: host.onError,
    steps,
    interceptors: interceptors.length > 0 ? interceptors : undefined,
    envDefaults: host.envDefaults,
  }
}

/**
 * Whether `applyTemplate(host, template)` can run without error, for auto-binding.
 *
 * Returns `false` (instead of throwing) when the host has no endpoint for a slot the
 * template declares: `mt.json` bindings are opt-in, so such a host stays plain.
 * Structural template problems (no hole, malformed hole) still throw.
 */
export function canBindTemplate(
  host: Pipeline,
  template: Pipeline,
  options: SlotTemplateOptions = {},
): boolean {
  const op = 'canBindTemplate'
  if (!isPipeline(host)) {
    throw new TypeError(`${op}: host must be an object with a string id and a steps array`)
  }
  const view = typeof template === 'object' && template !== null ? templateView(template) : template
  if (!isPipeline(view)) {
    throw new TypeError(`${op}: template must be an object with a string id and a steps array`)
  }
  const defaultSlot = options.defaultSlot ?? DEFAULT_SLOT
  const templateSteps = view.steps
  const templateSourceIndex = templateSteps.findIndex((step) => step.type === 'source')
  const templateTargetIndex = templateSteps.findIndex((step) => step.type === 'target')
  const sourceHole = readHole(op, view, 'source', templateSteps[templateSourceIndex], defaultSlot)
  const targetHole = readHole(op, view, 'target', templateSteps[templateTargetIndex], defaultSlot)
  if (!sourceHole && !targetHole) throw noHoleError(op, view.id)

  const hostSteps = host.steps
  const hostTargetIndex = hostSteps.findIndex((step) => step.type === 'target')
  const subflow =
    targetHole && hostTargetIndex < 0
      ? subflowTarget(hostSteps, targetHole, defaultSlot)
      : undefined
  if (targetHole) {
    if (hostTargetIndex >= 0) {
      if (!hostEndpointSlotMatches(hostSteps, 'target', targetHole.slot, defaultSlot)) {
        return false
      }
    } else if (!subflow) {
      return false
    }
  }
  if (subflow) return true
  if (sourceHole && !hostEndpointSlotMatches(hostSteps, 'source', sourceHole.slot, defaultSlot)) {
    return false
  }
  return true
}

/**
 * Apply several templates to `host`. Order is outermost-first: `templates[0]` ends up on
 * the outside (its endpoint is the result's endpoint, its interceptors run first, its tail
 * steps sit closest to the target).
 */
export function applyTemplates(
  host: Pipeline,
  templates: readonly Pipeline[],
  options: SlotTemplateOptions = {},
): Pipeline {
  if (templates.length === 0) return host
  let result = host
  for (let index = templates.length - 1; index >= 0; index--) {
    const template = templates[index]
    if (!template) continue
    result = applyTemplate(result, template, options)
  }
  return result
}

/**
 * Definition-time guard for a pipeline that declares `slot://` holes but has no template
 * to fill them (neither passed to `definePipeline(config, ...templates)` nor bound later).
 */
export function assertNoOrphanSlots(pipeline: Pipeline): void {
  for (const step of pipeline.steps) {
    const uri = step.config.uri
    if (typeof uri === 'string' && uri.startsWith(SLOT_HOLE_SCHEME)) {
      throw new TypeError(
        `Pipeline '${pipeline.id}': '${uri}' is a slot hole but no template was applied — pass templates to definePipeline(config, ...templates) or bind one in mt.json slots`,
      )
    }
  }
}

/** Raw builder fields needed to materialize a `Pipeline` without touching builder getters. */
export interface PipelineFields {
  id: string
  retry: RetryPolicy
  onError: 'fail-run' | 'skip-item' | 'dead-letter'
  steps: PipelineStep[]
  interceptors?: readonly PipelineInterceptor[]
  envDefaults?: Record<string, string>
}

/** Builder-side materialization: templates applied (if any) and orphan holes rejected. */
export function materializePipeline(
  fields: PipelineFields,
  templates: readonly Pipeline[],
  defaultSlot: string,
): Pipeline {
  const pipeline = materializeTemplate(fields, templates, defaultSlot)
  if (templates.length === 0) assertNoOrphanSlots(pipeline)
  return pipeline
}

/** Template-side materialization: templates applied (if any), `slot://` holes allowed. */
export function materializeTemplate(
  fields: PipelineFields,
  templates: readonly Pipeline[],
  defaultSlot: string,
): Pipeline {
  const pipeline: Pipeline = {
    id: fields.id,
    retry: fields.retry,
    onError: fields.onError,
    steps: fields.steps,
    interceptors:
      fields.interceptors && fields.interceptors.length > 0 ? fields.interceptors : undefined,
    envDefaults: fields.envDefaults,
  }
  if (templates.length === 0) return pipeline
  return applyTemplates(pipeline, templates, { defaultSlot })
}
