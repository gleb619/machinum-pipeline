/**
 * `mt.json -> slots` — automatic slot-template binding for `loadRunnable()`.
 *
 * Each declaration names a template module and the pipeline ids it applies to. Declarations
 * apply in file order, outermost first. A host without an endpoint for a slot the template
 * declares stays plain (unlike the explicit `definePipeline(cfg, template)` form, which errors).
 */

import { basename, extname, isAbsolute, relative, resolve } from 'node:path'
import { readMtConfig } from './config.js'
import { RAW_PIPELINE } from './dsl/pipeline-utils.js'
import { importPipelineModule } from './module-loader.js'
import { DEFAULT_SLOT, type SlotTemplateOptions, applyTemplates, canBindTemplate } from './slots.js'
import { matchesGlob } from './sync/scope.js'
import type { Pipeline } from './types.js'

/** A validated `mt.json -> slots.<name>` declaration, before its module is loaded. */
export interface SlotBindingSettings {
  /** Config key (`slots.<name>`), used in errors. */
  readonly name: string
  /** Project-(mt.json-)relative template module path, verbatim from config. */
  readonly from: string
  /** Pipeline-id globs the template applies to. */
  readonly pipelines: readonly string[]
  /** Pipeline-id globs that stay plain. */
  readonly exclude: readonly string[]
  readonly enabled: boolean
}

/** A declaration with its template pipeline loaded. */
export interface LoadedSlotBinding extends SlotBindingSettings {
  readonly template: Pipeline
}

/** The resolved `meta.slot` + every loaded declaration, in declaration order. */
export interface SlotBindings {
  readonly defaultSlot: string
  readonly bindings: readonly LoadedSlotBinding[]
}

const MODULE_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs'])
const BINDING_KEYS = new Set(['from', 'pipelines', 'exclude', 'enabled'])

/** Looks like a pipeline without materializing a builder's `.steps` (which rejects holes). */
interface PipelineShaped {
  readonly id?: unknown
  readonly steps?: unknown
  readonly [RAW_PIPELINE]?: unknown
}

function configError(detail: string): Error {
  return new Error(`Invalid mt.json: ${detail}`)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `mt.json -> meta.slot` (default `'main'`). */
export function parseSlotName(meta: unknown): string {
  if (meta === undefined) return DEFAULT_SLOT
  if (!isPlainObject(meta)) throw configError('meta must be an object')
  const slot = meta.slot
  if (slot === undefined) return DEFAULT_SLOT
  if (typeof slot !== 'string' || slot.trim() === '') {
    throw configError('meta.slot must be a non-empty string')
  }
  return slot
}

/**
 * Validate the raw `slots` block. Pure: no module loading, no file access.
 * Exported so schema errors can be tested without a run.
 */
export function parseSlotsConfig(value: unknown): SlotBindingSettings[] {
  if (value === undefined) return []
  if (!isPlainObject(value)) throw configError('slots must be an object')

  const bindings: SlotBindingSettings[] = []
  for (const [name, raw] of Object.entries(value)) {
    const key = `slots.${name}`
    if (typeof raw === 'string') {
      bindings.push({
        name,
        from: nonEmptyString(raw, key, 'the template path'),
        pipelines: ['*'],
        exclude: [],
        enabled: true,
      })
      continue
    }
    if (!isPlainObject(raw)) {
      throw configError(`${key} must be a path string or an object, got ${describe(raw)}`)
    }
    for (const field of Object.keys(raw)) {
      if (!BINDING_KEYS.has(field)) throw configError(`${key}.${field} is not valid`)
    }
    bindings.push({
      name,
      from: nonEmptyString(raw.from, `${key}.from`, 'the template path'),
      pipelines: globList(raw.pipelines, `${key}.pipelines`, ['*']),
      exclude: globList(raw.exclude, `${key}.exclude`, []),
      enabled: booleanFlag(raw.enabled, `${key}.enabled`),
    })
  }
  return bindings
}

function nonEmptyString(value: unknown, key: string, what: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw configError(`${key} must be a non-empty string (${what})`)
  }
  return value
}

function globList(value: unknown, key: string, fallback: readonly string[]): string[] {
  if (value === undefined) return [...fallback]
  if (!Array.isArray(value)) throw configError(`${key} must be an array of glob strings`)
  return value.map((entry, index) => {
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw configError(`${key}[${index}] must be a non-empty glob string`)
    }
    return entry
  })
}

function booleanFlag(value: unknown, key: string): boolean {
  if (value === undefined) return true
  if (typeof value !== 'boolean') throw configError(`${key} must be a boolean`)
  return value
}

function describe(value: unknown): string {
  return JSON.stringify(value) ?? String(value)
}

/** Read `mt.json` at `projectRoot`, validate it and load every enabled template module. */
export async function loadSlotBindings(projectRoot: string): Promise<SlotBindings> {
  const config = await readMtConfig(projectRoot)
  const defaultSlot = parseSlotName(config.meta)
  const declared = parseSlotsConfig(config.slots)
  const bindings: LoadedSlotBinding[] = []
  for (const binding of declared) {
    if (!binding.enabled) continue
    bindings.push({ ...binding, template: await loadTemplateModule(projectRoot, binding) })
  }
  return { defaultSlot, bindings }
}

async function loadTemplateModule(
  projectRoot: string,
  binding: SlotBindingSettings,
): Promise<Pipeline> {
  const key = `slots.${binding.name}.from`
  const filePath = resolveTemplatePath(projectRoot, key, binding.from)
  let mod: Record<string, unknown>
  try {
    mod = await importPipelineModule(filePath)
  } catch (error) {
    throw configError(`${key}: cannot load '${binding.from}': ${errorMessage(error)}`)
  }
  return selectTemplateExport(mod, key, binding.from, filePath)
}

/**
 * Pick the template export. Preference order: `slotPipe` (the canonical template marker),
 * `default`, the export named after the file (`slots/git.ts` -> `git`), then a single
 * unambiguous pipeline export.
 */
function selectTemplateExport(
  mod: Record<string, unknown>,
  key: string,
  from: string,
  filePath: string,
): Pipeline {
  const base = basename(filePath, extname(filePath))
  const preferred = [mod.slotPipe, mod.default, mod[base], mod[camelCase(base)]]
  for (const candidate of preferred) {
    if (isTemplatePipeline(candidate)) return candidate
  }
  const exported = Object.values(mod).filter(isTemplatePipeline)
  const [only] = exported
  if (exported.length === 1 && only) return only
  const detail =
    exported.length > 1
      ? `found ${exported.length} pipelines — rename one to 'slotPipe' or export it as default`
      : `expected a default export, 'slotPipe', or an export named '${base}'`
  throw configError(`${key}: '${from}' exports no template pipeline (${detail})`)
}

function isTemplatePipeline(value: unknown): value is Pipeline {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as PipelineShaped
  if (typeof candidate.id !== 'string') return false
  if (typeof candidate[RAW_PIPELINE] === 'function') return true
  try {
    return Array.isArray(candidate.steps)
  } catch {
    // A builder with orphan `slot://` holes throws from the `.steps` getter.
    return false
  }
}

function camelCase(text: string): string {
  return text.replace(/[-_.]+([a-zA-Z0-9])/g, (_, char: string) => char.toUpperCase())
}

function resolveTemplatePath(projectRoot: string, key: string, from: string): string {
  if (isAbsolute(from)) {
    throw configError(`${key}: must be relative to the mt.json directory, got '${from}'`)
  }
  const root = resolve(projectRoot)
  const filePath = resolve(root, from)
  const rel = relative(root, filePath)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw configError(`${key}: must stay inside the project tree, got '${from}'`)
  }
  if (!MODULE_EXTENSIONS.has(extname(filePath))) {
    throw configError(`${key}: must point to a .ts or .js module, got '${from}'`)
  }
  return filePath
}

/** Bindings whose globs select `pipelineId` and that are enabled. */
export function bindingsForPipeline<T extends SlotBindingSettings>(
  pipelineId: string,
  bindings: readonly T[],
): T[] {
  return bindings.filter(
    (binding) =>
      binding.enabled &&
      binding.pipelines.some((pattern) => matchesGlob(pipelineId, pattern)) &&
      !binding.exclude.some((pattern) => matchesGlob(pipelineId, pattern)),
  )
}

/**
 * Apply every matching binding to `pipeline`. Unmatched pipelines and hosts without an
 * endpoint for a declared slot are returned unchanged (same identity).
 */
export function applySlotBinding(pipeline: Pipeline, set: SlotBindings): Pipeline {
  if (set.bindings.length === 0) return pipeline
  const selected = bindingsForPipeline(pipeline.id, set.bindings)
  if (selected.length === 0) return pipeline

  const options: SlotTemplateOptions = { defaultSlot: set.defaultSlot }
  const templates: Pipeline[] = []
  for (const binding of selected) {
    let applicable: boolean
    try {
      applicable = canBindTemplate(pipeline, binding.template, options)
    } catch (error) {
      throw configError(`slots.${binding.name}.from: ${errorMessage(error)}`)
    }
    if (applicable) templates.push(binding.template)
  }
  if (templates.length === 0) return pipeline
  return applyTemplates(pipeline, templates, options)
}

/** Apply slot bindings to a pipeline list. */
export function applySlotBindings(pipelines: readonly Pipeline[], set: SlotBindings): Pipeline[] {
  if (set.bindings.length === 0) return [...pipelines]
  return pipelines.map((pipeline) => applySlotBinding(pipeline, set))
}
