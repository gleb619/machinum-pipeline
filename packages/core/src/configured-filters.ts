import { extname, isAbsolute, relative, resolve } from 'node:path'
import { MODULE_EXTENSIONS, RESERVED_KEYS } from './constants.js'
import { FILTER_NAME_PATTERN } from './filter-uri.js'
import { filters, resolveFilter } from './filters.js'
import { importPipelineModule } from './module-loader.js'
import type {
  Filter,
  FilterAppliesTo,
  FilterParamSpec,
  FilterPredicate,
  FilterPrepare,
} from './types.js'
import type {
  ConfiguredBuiltinFilter,
  ConfiguredFilter,
  ConfiguredModuleFilter,
} from './types/config.js'

export type { ConfiguredBuiltinFilter, ConfiguredFilter, ConfiguredModuleFilter }

/**
 * `mt.json -> filters` — project-scoped `filter://<name>` declarations.
 *
 * Both kinds are resolved into `GlobalContext.filters` at load time, never written
 * into the process-wide code registry:
 *
 * - `builtin`: an alias-like binding to an already registered filter, with config
 *   values merged over that filter's declared defaults.
 * - `module`: a project-tree module exporting a predicate (or a `defineFilter`
 *   registration) exposed under the config key.
 *
 * A config key that collides with a code-registered filter or alias is a hard error.
 * Two projects loaded in one process therefore cannot see each other's filters.
 */

// constants-allow: value derived from runtime/module state
const APPLIES_TO = new Set<FilterAppliesTo>(['number', 'string', 'exchange'])
// constants-allow: value derived from runtime/module state
const PARAM_TYPES = new Set<FilterParamSpec['type']>(['string', 'number', 'boolean', 'range'])

function configError(detail: string): Error {
  return new Error(`Invalid mt.json: ${detail}`)
}

function filterKey(name: string, field?: string): string {
  return field === undefined ? `filters.${name}` : `filters.${name}.${field}`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function assertFilterName(name: string, key: string): void {
  if (!FILTER_NAME_PATTERN.test(name)) {
    throw configError(
      `${key}: invalid filter name '${name}' — expected lowercase kebab-case, e.g. 'big-chapters'`,
    )
  }
}

/**
 * Validate the raw `filters` block. Pure: no registry access, no module loading.
 * Exported so schema errors can be tested and reused without a pipeline run.
 */
export function parseFiltersConfig(value: unknown): Record<string, ConfiguredFilter> {
  if (value === undefined) return {}
  if (!isPlainObject(value)) throw configError('filters must be an object')

  const declared: Record<string, ConfiguredFilter> = {}
  for (const [name, raw] of Object.entries(value)) {
    assertFilterName(name, filterKey(name))
    if (!isPlainObject(raw)) throw configError(`${filterKey(name)} must be an object`)

    const kind = raw.kind
    if (kind !== 'builtin' && kind !== 'module') {
      throw configError(`${filterKey(name, 'kind')} must be "builtin" or "module"`)
    }

    const describe = raw.describe
    if (describe !== undefined && typeof describe !== 'string') {
      throw configError(`${filterKey(name, 'describe')} must be a string`)
    }

    if (kind === 'builtin') {
      if (raw.from !== undefined) {
        throw configError(`${filterKey(name, 'from')} is only valid for kind "module"`)
      }
      const use = raw.use
      if (typeof use !== 'string' || use === '') {
        throw configError(`${filterKey(name, 'use')} must be a non-empty filter name`)
      }
      assertFilterName(use, filterKey(name, 'use'))
      const params: Record<string, unknown> = {}
      for (const [key, param] of Object.entries(raw)) {
        if (RESERVED_KEYS.has(key)) continue
        params[key] = param
      }
      declared[name] = {
        kind: 'builtin',
        use,
        ...(describe === undefined ? {} : { describe }),
        params: Object.freeze(params),
      }
      continue
    }

    if (raw.use !== undefined) {
      throw configError(`${filterKey(name, 'use')} is only valid for kind "builtin"`)
    }
    const from = raw.from
    if (typeof from !== 'string' || from.trim() === '') {
      throw configError(`${filterKey(name, 'from')} must be a non-empty path`)
    }
    for (const key of Object.keys(raw)) {
      if (!RESERVED_KEYS.has(key)) {
        throw configError(`${filterKey(name, key)} is not valid for kind "module"`)
      }
    }
    declared[name] = {
      kind: 'module',
      from,
      ...(describe === undefined ? {} : { describe }),
    }
  }
  return declared
}

/**
 * Validate one `mt.json -> filters` block and resolve every declaration into a
 * project-scoped filter map for `GlobalContext.filters`. No process-wide registry
 * mutation: repeated loads for different projects cannot collide, and repeated
 * loads for the same project are idempotent (module imports are ESM-cached).
 *
 * Returns the declarations keyed by config name, in declaration order.
 */
export async function loadConfiguredFilters(
  projectRoot: string,
  ...value: [] | [unknown]
): Promise<Readonly<Record<string, Filter>>> {
  // The one-argument form is a convenience for callers that only have the project root:
  // read mt.json here instead of taking a dependency on config.ts at module load.
  const block =
    value.length > 0
      ? value[0]
      : (await import('./config.js')).readMtConfig(projectRoot).then((config) => config.filters)
  const declared = parseFiltersConfig(block)
  const loaded: Record<string, Filter> = {}

  for (const [name, entry] of Object.entries(declared)) {
    if (filters.has(name)) {
      throw configError(
        `${filterKey(name)}: filter '${name}' is already registered; duplicate names are not allowed`,
      )
    }
    loaded[name] =
      entry.kind === 'builtin'
        ? buildBuiltinFilter(name, entry)
        : await loadModuleFilter(projectRoot, name, entry)
  }
  return Object.freeze(loaded)
}

/**
 * @deprecated Use {@link loadConfiguredFilters} through `loadGlobalContext()`.
 * Kept as a compatibility shim: it loads the block and returns the declared names
 * without touching the process-wide registry.
 */
export async function registerConfiguredFilters(projectRoot: string): Promise<string[]> {
  const loaded = await loadConfiguredFilters(projectRoot)
  return Object.keys(loaded)
}

/** @deprecated No cache is kept; project filters live on each `GlobalContext`. */
export function resetConfiguredFilterCache(): void {}

function buildBuiltinFilter(name: string, entry: ConfiguredBuiltinFilter): Filter {
  const target = filters.get(entry.use)
  if (!target) {
    throw configError(
      `${filterKey(name, 'use')}: unknown filter '${entry.use}' — no registered filter with that name`,
    )
  }
  const uri = buildTargetUri(name, entry.use, target, entry.params)
  // Coerce/validate against the target's declared param specs before the entry is visible.
  try {
    resolveFilter(uri, filterKey(name))
  } catch (error) {
    throw configError(error instanceof Error ? error.message : String(error))
  }

  const specs = withConfigDefaults(target.params, entry.params)
  const description = entry.describe ?? target.description
  const base = {
    name,
    ...(description === undefined ? {} : { description }),
    ...(target.appliesTo === undefined ? {} : { appliesTo: target.appliesTo }),
    ...(specs === undefined ? {} : { params: Object.freeze(specs) }),
  }
  return Object.freeze(
    'when' in target ? { ...base, when: target.when } : { ...base, prepare: target.prepare },
  )
}

/**
 * Turn config-provided params into defaults on the target's specs, so resolving
 * `filter://<config-name>` (with no URI params) yields the config values, while an
 * explicit URI param still wins. `resolved.params` holds the coerced config values.
 */
function withConfigDefaults(
  specs: readonly FilterParamSpec[] | undefined,
  provided: Readonly<Record<string, unknown>>,
): readonly FilterParamSpec[] | undefined {
  if (!specs) return undefined
  return specs.map((spec) => {
    if (!Object.hasOwn(provided, spec.name)) return spec
    return { ...spec, default: defaultFor(provided[spec.name]) }
  })
}

function defaultFor(value: unknown): string | number | boolean {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (isPlainObject(value)) {
    return `${String(value.from)}..${String(value.to)}`
  }
  return String(value)
}

/** Turn a config param bag into a `filter://` URI the target filter accepts. */
function buildTargetUri(
  name: string,
  use: string,
  target: Filter,
  params: Readonly<Record<string, unknown>>,
): string {
  const specs = target.params ?? []
  for (const key of Object.keys(params)) {
    if (!specs.some((spec) => spec.name === key)) {
      const hint = specs.length === 0 ? ' (it takes no parameters)' : ''
      throw configError(`${filterKey(name)}: filter '${use}' has no parameter '${key}'${hint}`)
    }
  }

  const pathSegments: string[] = []
  const query: string[] = []
  let omittedPath = false

  for (const spec of specs) {
    const provided = Object.hasOwn(params, spec.name)
    if (spec.in === 'path') {
      if (!provided) {
        if (spec.required) {
          throw configError(`${filterKey(name)}: filter '${use}' requires parameter '${spec.name}'`)
        }
        omittedPath = true
        continue
      }
      if (omittedPath) {
        throw configError(
          `${filterKey(name)}: filter '${use}' path parameters must be supplied in order`,
        )
      }
      pathSegments.push(encodeURIComponent(formatParam(name, spec.name, params[spec.name])))
      continue
    }
    if (!provided) continue
    query.push(
      `${encodeURIComponent(spec.name)}=${encodeURIComponent(
        formatParam(name, spec.name, params[spec.name]),
      )}`,
    )
  }

  const path = pathSegments.length === 0 ? '' : `/${pathSegments.join('/')}`
  const search = query.length === 0 ? '' : `?${query.join('&')}`
  return `filter://${use}${path}${search}`
}

function formatParam(configName: string, param: string, value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (
    isPlainObject(value) &&
    typeof value.from === 'number' &&
    typeof value.to === 'number' &&
    Number.isFinite(value.from) &&
    Number.isFinite(value.to)
  ) {
    return `${value.from}..${value.to}`
  }
  throw configError(
    `${filterKey(configName)}: parameter '${param}' must be a string, number, boolean or { from, to } range`,
  )
}

async function loadModuleFilter(
  projectRoot: string,
  name: string,
  entry: ConfiguredModuleFilter,
): Promise<Filter> {
  const filePath = resolveModulePath(projectRoot, name, entry.from)
  let mod: Record<string, unknown>
  try {
    mod = await importPipelineModule(filePath)
  } catch (error) {
    throw configError(
      `${filterKey(name, 'from')}: cannot load '${entry.from}': ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }

  const definition = normalizeModuleExport(mod, name)
  const description = entry.describe ?? definition.description
  return Object.freeze({
    name,
    ...(description === undefined ? {} : { description }),
    ...(definition.appliesTo === undefined ? {} : { appliesTo: definition.appliesTo }),
    ...(definition.params === undefined ? {} : { params: definition.params }),
    ...(definition.when !== undefined
      ? { when: definition.when }
      : { prepare: definition.prepare }),
  } as Filter)
}

interface ModuleDefinition {
  when?: FilterPredicate
  prepare?: FilterPrepare
  params?: readonly FilterParamSpec[]
  description?: string
  appliesTo?: FilterAppliesTo
}

/** Accept a bare predicate, a `defineFilter().register()` result, or a definition object. */
function normalizeModuleExport(mod: Record<string, unknown>, name: string): ModuleDefinition {
  const exported = mod.default
  const definition: ModuleDefinition = {}

  if (typeof exported === 'function') {
    definition.when = exported as FilterPredicate
  } else if (isPlainObject(exported)) {
    const when = exported.when ?? exported.predicate
    if (typeof when === 'function') definition.when = when as FilterPredicate
    else if (typeof exported.prepare === 'function') {
      definition.prepare = exported.prepare as FilterPrepare
    } else {
      throw moduleError(name, "default export must export a 'when' or 'prepare' function")
    }
    const description = exported.description ?? exported.describe
    if (typeof description === 'string') definition.description = description
    const params = exported.params ?? mod.params
    if (params !== undefined) definition.params = validateParamSpecs(name, params)
    const appliesTo = exported.appliesTo ?? mod.appliesTo
    if (appliesTo !== undefined) definition.appliesTo = validateAppliesTo(name, appliesTo)
  } else {
    throw moduleError(
      name,
      'default export must be a predicate function or a filter definition object',
    )
  }

  if (definition.description === undefined) {
    const description = mod.description ?? mod.describe
    if (typeof description === 'string') definition.description = description
  }
  if (definition.params === undefined && mod.params !== undefined) {
    definition.params = validateParamSpecs(name, mod.params)
  }
  if (definition.appliesTo === undefined && mod.appliesTo !== undefined) {
    definition.appliesTo = validateAppliesTo(name, mod.appliesTo)
  }

  if (definition.when === undefined && definition.prepare === undefined) {
    throw moduleError(name, "the module must provide a predicate ('when') or a 'prepare' hook")
  }
  return definition
}

function moduleError(name: string, detail: string): Error {
  return configError(`${filterKey(name, 'from')}: module ${detail}`)
}

function validateParamSpecs(name: string, value: unknown): readonly FilterParamSpec[] {
  if (!Array.isArray(value)) throw moduleError(name, "'params' must be an array")
  const specs: FilterParamSpec[] = []
  for (const [index, raw] of value.entries()) {
    if (!isPlainObject(raw)) throw moduleError(name, `params[${index}] must be an object`)
    if (typeof raw.name !== 'string' || raw.name === '') {
      throw moduleError(name, `params[${index}].name must be a non-empty string`)
    }
    if (raw.in !== 'path' && raw.in !== 'query') {
      throw moduleError(name, `params[${index}].in must be "path" or "query"`)
    }
    if (typeof raw.type !== 'string' || !PARAM_TYPES.has(raw.type as FilterParamSpec['type'])) {
      throw moduleError(name, `params[${index}].type must be string, number, boolean or range`)
    }
    specs.push(raw as unknown as FilterParamSpec)
  }
  return Object.freeze(specs)
}

function validateAppliesTo(name: string, value: unknown): FilterAppliesTo {
  const candidate = Array.isArray(value) ? value[0] : value
  if (typeof candidate !== 'string' || !APPLIES_TO.has(candidate as FilterAppliesTo)) {
    throw moduleError(name, "'appliesTo' must be one of number, string, exchange")
  }
  return candidate as FilterAppliesTo
}

/** Resolve a module path inside the project tree; absolute paths and `..` escapes are rejected. */
function resolveModulePath(projectRoot: string, name: string, from: string): string {
  if (isAbsolute(from)) {
    throw configError(
      `${filterKey(name, 'from')}: must be relative to the mt.json directory, got '${from}'`,
    )
  }
  const root = resolve(projectRoot)
  const filePath = resolve(root, from)
  const rel = relative(root, filePath)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw configError(
      `${filterKey(name, 'from')}: must stay inside the project tree, got '${from}'`,
    )
  }
  if (!MODULE_EXTENSIONS.has(extname(filePath))) {
    throw configError(
      `${filterKey(name, 'from')}: must point to a .ts or .js module, got '${from}'`,
    )
  }
  return filePath
}
