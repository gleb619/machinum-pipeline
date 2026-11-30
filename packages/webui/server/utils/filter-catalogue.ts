import {
  discoverPipelines,
  importPipelineModule,
  listFilterAliases,
  listFilters,
  loadConfiguredFilters,
  parseFiltersConfig,
  readMtConfig,
  resolveFilter,
} from '@mt/core'
import type { Filter, FilterParamSpec, Pipeline, PipelineStep } from '@mt/core'
import { isPipeline } from './find-tool.js'
import { withProjectRootEnv } from './project-root-env.js'

/**
 * `filter://` catalogue for the registry screen (`GET /api/filters`, T378).
 *
 * Three sources, merged into one name-keyed list:
 * - the process-wide code registry (`listFilters()` / `listFilterAliases()`). The backend may not
 *   import `@mt/filters` (`tests/layers.arch.test.ts`), so the builtin set is present exactly when
 *   the entry point imported it — `mt serve` does (packages/cli/src/index.ts).
 * - the served `mt.json -> filters` declarations, resolved per entry so one broken binding only
 *   costs its own row.
 * - the `filter` steps of the project's declared pipelines, which supply `usedBy` and the
 *   example URIs an author actually wrote.
 */

/** Origin of a row: code registry, registry alias, or `mt.json` declaration. */
export type FilterRegistryKind = 'code' | 'alias' | 'project'

/** One declared parameter of a filter, normalised for rendering. */
export interface FilterRegistryParam {
  name: string
  in: 'path' | 'query'
  type: string
  required: boolean
  default: string | null
  min: number | null
  max: number | null
}

/** One catalogue row: a `filter://` name plus everything the screen shows about it. */
export interface FilterRegistryEntry {
  name: string
  /** `filter://<name>` — the URI an author starts from. */
  uri: string
  /** Parameterised usage form: `filter://gt/<n>`, `filter://no-repetition?min=<number>`. */
  usage: string
  kind: FilterRegistryKind
  /** `mt.json` binding kind for project rows; `null` otherwise. */
  binding: 'builtin' | 'module' | null
  /** URI the name expands to (alias target, builtin binding); `null` for a plain filter. */
  target: string | null
  description: string | null
  appliesTo: string | null
  /** True for a `prepare` filter: it derives its predicate from the stream. */
  stateful: boolean
  params: FilterRegistryParam[]
  /** Copyable `filter://` URIs: the project's own usages first, then a generated example. */
  examples: string[]
  /** Declared paths of every project pipeline that uses the name. */
  usedBy: string[]
}

export interface FilterRegistry {
  schemaVersion: 1
  filters: FilterRegistryEntry[]
  /** Per-module load failures and unresolvable names; never a 500. */
  warnings: string[]
}

/** Authored URIs and pipeline paths collected from the project's `filter` steps. */
interface FilterUsage {
  uris: string[]
  pipelines: string[]
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function paramOf(spec: FilterParamSpec): FilterRegistryParam {
  return {
    name: spec.name,
    in: spec.in,
    type: spec.type,
    required: spec.required === true,
    default: spec.default === undefined ? null : String(spec.default),
    min: spec.min ?? null,
    max: spec.max ?? null,
  }
}

/** Usage spelling with each parameter named, mirroring `pnpm filters`. */
function usageOf(uri: string, params: readonly FilterRegistryParam[]): string {
  const path = params
    .filter((param) => param.in === 'path')
    .map((param) => `/<${param.name}>`)
    .join('')
  const query = params
    .filter((param) => param.in === 'query')
    .map((param) => `${param.name}=<${param.type}>`)
  return `${uri}${path}${query.length === 0 ? '' : `?${query.join('&')}`}`
}

/** One concrete parameter value: the declared default, else a small valid stand-in. */
function exampleValue(param: FilterRegistryParam): string {
  if (param.default !== null) return param.default
  switch (param.type) {
    case 'number':
      return String(Math.max(param.min ?? 1, 1))
    case 'range':
      return '1..10'
    case 'boolean':
      return 'true'
    default:
      return `<${param.name}>`
  }
}

/**
 * Concrete example built from the declared params: required and defaulted path values (in order)
 * plus required and defaulted query options. Path parameters must be supplied in order, so a
 * path param without a value ends the segment list.
 */
function generatedExample(uri: string, params: readonly FilterRegistryParam[]): string {
  const path: string[] = []
  const query: string[] = []
  for (const param of params) {
    const filled = param.required || param.default !== null
    if (param.in === 'path') {
      if (!filled) break
      path.push(exampleValue(param))
      continue
    }
    if (filled) query.push(`${param.name}=${exampleValue(param)}`)
  }
  let example = uri
  if (path.length > 0) example += `/${path.join('/')}`
  if (query.length > 0) example += `?${query.join('&')}`
  return example
}

/** Keep the first example the registry itself accepts, so the UI never offers a rejected URI. */
function pickExample(candidates: string[]): string {
  for (const candidate of candidates) {
    try {
      resolveFilter(candidate, 'GET /api/filters')
      return candidate
    } catch {
      // Not a resolvable URI — try the next candidate.
    }
  }
  return candidates[candidates.length - 1] ?? ''
}

function addUsage(usage: Map<string, FilterUsage>, name: string, declared: string, uri: string) {
  const entry = usage.get(name) ?? { uris: [], pipelines: [] }
  if (!entry.uris.includes(uri)) entry.uris.push(uri)
  if (!entry.pipelines.includes(declared)) entry.pipelines.push(declared)
  usage.set(name, entry)
}

/** Walk a pipeline and its child pipelines, recording every named `filter` step. */
function collectStepUsage(
  pipeline: Pipeline,
  declared: string,
  usage: Map<string, FilterUsage>,
  seen: Set<Pipeline>,
): void {
  if (seen.has(pipeline)) return
  seen.add(pipeline)
  for (const step of pipeline.steps as PipelineStep[]) {
    if (step.type === 'filter') {
      const config = step.config
      const uri = typeof config.uri === 'string' ? config.uri : ''
      const authored = typeof config.name === 'string' ? config.name : ''
      if (!uri.startsWith('filter://') || authored === '') {
        // `.filter(predicate)` shares the step type; `inline:<pipelineId>#<n>` is not catalogue-able.
        continue
      }
      addUsage(usage, authored, declared, uri)
      const ref = config.ref as { kind?: unknown; filter?: { name?: unknown } } | undefined
      const canonical =
        ref?.kind === 'filter' && typeof ref.filter?.name === 'string' ? ref.filter.name : null
      if (canonical !== null && canonical !== authored) addUsage(usage, canonical, declared, uri)
      continue
    }
    const child = config2Pipeline(step.config)
    if (child) collectStepUsage(child, declared, usage, seen)
    for (const branch of config2Pipelines(step.config)) {
      collectStepUsage(branch, declared, usage, seen)
    }
  }
}

function config2Pipeline(config: Record<string, unknown>): Pipeline | null {
  return isPipeline(config.pipeline) ? (config.pipeline as Pipeline) : null
}

function config2Pipelines(config: Record<string, unknown>): Pipeline[] {
  return Array.isArray(config.pipelines) ? (config.pipelines as unknown[]).filter(isPipeline) : []
}

/** Every named `filter://` usage of the project's declared pipelines. */
async function collectUsage(
  projectRoot: string,
  warnings: string[],
): Promise<Map<string, FilterUsage>> {
  const usage = new Map<string, FilterUsage>()
  const seen = new Set<Pipeline>()
  for (const entry of await discoverPipelines(projectRoot)) {
    try {
      const module = (await withProjectRootEnv(projectRoot, () =>
        importPipelineModule(entry.path),
      )) as Record<string, unknown>
      for (const value of Object.values(module)) {
        if (isPipeline(value)) collectStepUsage(value, entry.declared, usage, seen)
      }
    } catch (error) {
      warnings.push(`${entry.declared}: ${messageOf(error)}`)
    }
  }
  return usage
}

/** Registry entry (filter or alias) → catalogue row metadata. */
function codeEntry(
  name: string,
  kind: FilterRegistryKind,
  meta: {
    description?: string
    appliesTo?: string
    params?: readonly FilterParamSpec[]
    target?: string | null
    binding?: 'builtin' | 'module' | null
    stateful?: boolean
  },
): FilterRegistryEntry {
  const uri = `filter://${name}`
  const params = (meta.params ?? []).map(paramOf)
  return {
    name,
    uri,
    usage: usageOf(uri, params),
    kind,
    binding: meta.binding ?? null,
    target: meta.target ?? null,
    description: meta.description ?? null,
    appliesTo: meta.appliesTo ?? null,
    stateful: meta.stateful ?? false,
    params,
    examples: [],
    usedBy: [],
  }
}

function filterEntry(filter: Filter): FilterRegistryEntry {
  return codeEntry(filter.name, 'code', {
    description: filter.description,
    appliesTo: filter.appliesTo,
    params: filter.params,
    stateful: 'prepare' in filter,
  })
}

/** `mt.json -> filters` rows, one load per entry so a broken binding costs only its row. */
async function projectEntries(
  projectRoot: string,
  warnings: string[],
): Promise<FilterRegistryEntry[]> {
  const block = (await readMtConfig(projectRoot)).filters
  let declared: Record<string, { kind: 'builtin' | 'module'; use?: string; from?: string }>
  try {
    declared = parseFiltersConfig(block) as typeof declared
  } catch (error) {
    warnings.push(`mt.json: ${messageOf(error)}`)
    return []
  }

  const raw = block as Record<string, unknown>
  const entries: FilterRegistryEntry[] = []
  for (const [name, declaration] of Object.entries(declared)) {
    try {
      const loaded = await withProjectRootEnv(projectRoot, () =>
        loadConfiguredFilters(projectRoot, { [name]: raw[name] }),
      )
      const filter = Object.values(loaded)[0]
      if (!filter) continue
      entries.push(
        codeEntry(name, 'project', {
          description: filter.description,
          appliesTo: filter.appliesTo,
          params: filter.params,
          binding: declaration.kind,
          target: declaration.kind === 'builtin' ? `filter://${String(declaration.use)}` : null,
          stateful: 'prepare' in filter,
        }),
      )
    } catch (error) {
      warnings.push(`filters.${name}: ${messageOf(error)}`)
    }
  }
  return entries
}

/**
 * The catalogue behind `GET /api/filters`, sorted by name.
 *
 * Loads every declared pipeline module (top-level code runs, like `GET /api/tools`); a module that
 * fails to import is reported in `warnings` and the rest of the catalogue still answers.
 */
export async function buildFilterRegistry(projectRoot: string): Promise<FilterRegistry> {
  const warnings: string[] = []
  const usage = await collectUsage(projectRoot, warnings)
  const rows = [
    ...listFilters().map(filterEntry),
    ...listFilterAliases().map((alias) =>
      codeEntry(alias.alias, 'alias', {
        description: alias.description,
        target: alias.target,
      }),
    ),
    ...(await projectEntries(projectRoot, warnings)),
  ]

  const byName = new Map<string, FilterRegistryEntry>()
  for (const row of rows) {
    if (byName.has(row.name)) continue
    byName.set(row.name, row)
  }
  for (const [name, row] of byName) {
    // A project name is only resolvable through its GlobalContext, so no generated form is
    // validated for it: the declaration itself is the example an author copies.
    const generated =
      row.kind === 'code' ? pickExample([generatedExample(row.uri, row.params), row.uri]) : null
    const seen = usage.get(name)
    const examples = seen ? [...seen.uris] : []
    if (generated !== null && !examples.includes(generated)) examples.push(generated)
    row.examples = (examples.length > 0 ? examples : [row.uri]).slice(0, 3)
    if (seen) row.usedBy = [...seen.pipelines].sort((a, b) => a.localeCompare(b))
  }
  for (const name of usage.keys()) {
    if (!byName.has(name)) {
      warnings.push(`filter://${name}: no registered filter or mt.json declaration for this name`)
    }
  }

  return {
    schemaVersion: 1,
    filters: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)),
    warnings: [...new Set(warnings)],
  }
}
