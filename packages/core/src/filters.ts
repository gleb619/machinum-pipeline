import {
  FILTER_NAME_PATTERN,
  FILTER_RANGE_PATTERN,
  assertFilterName,
  filterOp,
  parseFilterUri,
} from './filter-uri.js'
import type {
  Filter,
  FilterAliasEntry,
  FilterAppliesTo,
  FilterParamSpec,
  FilterParams,
  FilterPredicate,
  FilterPrepare,
  FilterRef,
  ParsedFilterUri,
  ResolvedFilter,
} from './types.js'
import { MAX_URI_ALIAS_DEPTH } from './uri.js'

export { FILTER_NAME_PATTERN, FILTER_RANGE_PATTERN, parseFilterUri }

/**
 * Project-scoped filters layered over the process-wide registry. `GlobalContext.filters`
 * carries these and is looked up first; a config key that collides with a code-registered
 * name is rejected at load time, so the two scopes never overlap.
 */
export type FilterOverrides = Readonly<Record<string, Filter>>

/**
 * Named filters — the `filter://<name>` registry behind `.subflow('filter://…')`.
 *
 * A filter is one reusable predicate over a full Exchange: `true` keeps the envelope,
 * `false` drops it. Filters and aliases share one namespace, so a duplicate name is a hard
 * registration error; aliases are transparent (no engine node, just registry indirection)
 * and resolve through bounded chains.
 *
 * The registry is process-wide and code-only here; project scoped `mt.json` declarations
 * resolve at step initialization through {@link resolveFilter}.
 */

/** Coerce one raw parameter value to the declared type; `op` prefixes every error. */
function coerceValue(
  spec: FilterParamSpec,
  raw: string,
  op: string,
): string | number | boolean | { from: number; to: number } {
  switch (spec.type) {
    case 'string':
      return raw
    case 'number': {
      const value = Number(raw)
      if (!Number.isFinite(value)) {
        throw new TypeError(`${op}: parameter '${spec.name}' must be a number, got '${raw}'`)
      }
      if (spec.min !== undefined && value < spec.min) {
        throw new RangeError(`${op}: parameter '${spec.name}' must be >= ${spec.min}, got ${value}`)
      }
      if (spec.max !== undefined && value > spec.max) {
        throw new RangeError(`${op}: parameter '${spec.name}' must be <= ${spec.max}, got ${value}`)
      }
      return value
    }
    case 'boolean':
      if (raw !== 'true' && raw !== 'false') {
        throw new TypeError(
          `${op}: parameter '${spec.name}' must be 'true' or 'false', got '${raw}'`,
        )
      }
      return raw === 'true'
    case 'range': {
      const match = FILTER_RANGE_PATTERN.exec(raw)
      if (!match?.[1] || !match[2]) {
        throw new TypeError(
          `${op}: parameter '${spec.name}' must be a range like '1..10', got '${raw}'`,
        )
      }
      return { from: Number(match[1]), to: Number(match[2]) }
    }
  }
}

/**
 * Validate and coerce the URI's path/query values against the filter's declared specs.
 * Unknown options, missing required params and extra positional segments are early errors.
 */
function coerceParams(filter: Filter, parsed: ParsedFilterUri, op: string): FilterParams {
  const specs = filter.params ?? []
  if (specs.length === 0) {
    if (parsed.params.length > 0) {
      throw new TypeError(
        `${op}: filter '${filter.name}' takes no path parameters, got '${parsed.params.join('/')}'`,
      )
    }
    const queryKeys = Object.keys(parsed.query)
    if (queryKeys.length > 0) {
      throw new TypeError(
        `${op}: filter '${filter.name}' takes no query options, got '${queryKeys.join(', ')}'`,
      )
    }
    return Object.freeze({})
  }

  const out: Record<string, string | number | boolean | { from: number; to: number }> = {}
  let pathIndex = 0
  for (const spec of specs) {
    const raw = spec.in === 'path' ? parsed.params[pathIndex++] : parsed.query[spec.name]
    if (raw === undefined) {
      if (spec.default === undefined) {
        if (spec.required) {
          throw new TypeError(`${op}: filter '${filter.name}' requires parameter '${spec.name}'`)
        }
        continue
      }
      out[spec.name] = coerceValue(spec, String(spec.default), op)
      continue
    }
    out[spec.name] = coerceValue(spec, raw, op)
  }
  if (pathIndex < parsed.params.length) {
    throw new TypeError(
      `${op}: filter '${filter.name}' takes ${pathIndex} path parameter(s), got '${parsed.params.join('/')}'`,
    )
  }
  for (const key of Object.keys(parsed.query)) {
    if (!specs.some((spec) => spec.in === 'query' && spec.name === key)) {
      throw new TypeError(`${op}: filter '${filter.name}' has no option '${key}'`)
    }
  }
  return Object.freeze(out)
}

/** A parsed URI plus the alias names expanded to reach it. */
interface ExpandedFilterUri {
  readonly parsed: ParsedFilterUri
  readonly chain: readonly string[]
}

/**
 * Expand the alias chain of a parsed filter URI to its final filter name. Aliases are looked
 * up before filters (same namespace), chains are capped at {@link MAX_URI_ALIAS_DEPTH} and
 * cycles are rejected with the full chain.
 */
function expandFilterAliases(parsed: ParsedFilterUri, op: string): ExpandedFilterUri {
  let current = parsed
  const chain: string[] = []
  while (true) {
    const alias = filters.alias(current.name)
    if (!alias) return { parsed: current, chain }
    if (chain.includes(current.name)) {
      throw new TypeError(`${op}: circular filter alias: ${[...chain, current.name].join(' -> ')}`)
    }
    if (chain.length >= MAX_URI_ALIAS_DEPTH) {
      throw new TypeError(
        `${op}: filter alias chain exceeds ${MAX_URI_ALIAS_DEPTH} hops: ${[...chain, current.name].join(' -> ')}`,
      )
    }
    chain.push(current.name)
    current = parseFilterUri(alias.target, op)
  }
}

/** Accept a URI string or an already parsed result; keep the caller's op label. */
function parseInput(
  input: string | ParsedFilterUri,
  op: string | undefined,
): { parsed: ParsedFilterUri; op: string } {
  if (typeof input !== 'string') {
    return { parsed: input, op: op ?? filterOp(input.uri) }
  }
  const label = op ?? filterOp(input)
  return { parsed: parseFilterUri(input, label), op: label }
}

/** Render an alias chain for an error, e.g. `'series-filter' -> 'missing'`. */
function formatAliasChain(chain: readonly string[], target: string): string {
  return [...chain, target].map((name) => `'${name}'`).join(' -> ')
}

/**
 * Resolve a `filter://` URI to its registered filter and coerced params.
 * An unknown name (including an alias pointing at a nonexistent filter), unknown/bad
 * parameter or alias cycle throws a `TypeError` prefixed with the op label.
 */
export function resolveFilter(
  input: string | ParsedFilterUri,
  op?: string,
  overrides?: FilterOverrides,
): ResolvedFilter {
  const { parsed: base, op: label } = parseInput(input, op)
  const { parsed, chain } = expandFilterAliases(base, label)
  const filter = overrides?.[parsed.name] ?? filters.get(parsed.name)
  if (!filter) {
    const known = [...Object.keys(overrides ?? {}), ...filters.list().map((entry) => entry.name)]
    const via = chain.length > 0 ? ` (alias chain ${formatAliasChain(chain, parsed.name)})` : ''
    throw new TypeError(
      `${label}: unknown filter '${parsed.name}'${via} — registered filters include ` +
        `${known.length > 0 ? known.map((name) => `'${name}'`).join(', ') : '<none>'}`,
    )
  }
  return {
    filter,
    params: coerceParams(filter, parsed, label),
    pathParams: parsed.params,
    uri: parsed.uri,
  }
}

/**
 * Definition-time resolution: a code-registered name (or an alias resolving to one) is
 * validated immediately; anything else is deferred to step initialization as a
 * `{ kind: 'pending' }` ref, because it may be a project `mt.json` declaration.
 */
export function tryResolveFilter(
  input: string | ParsedFilterUri,
  op?: string,
  overrides?: FilterOverrides,
): FilterRef {
  const { parsed: base, op: label } = parseInput(input, op)
  const { parsed } = expandFilterAliases(base, label)
  if (overrides?.[parsed.name] === undefined && !filters.has(parsed.name)) {
    return { kind: 'pending', uri: base.uri }
  }
  const resolved = resolveFilter(parsed, label, overrides)
  return { kind: 'filter', filter: resolved.filter, params: resolved.params }
}

/** Builder returned by {@link defineFilter}. */
export interface FilterBuilder {
  /** The predicate: full Exchange in, keep/drop decision out. */
  when(predicate: FilterPredicate): FilterBuilder
  /**
   * Stateful pre-pass: derive a predicate from the stream segment before filtering starts.
   * Mutually exclusive with {@link when}; the hook itself is never persisted, and re-runs on
   * every attempt/resume over the input available at that point.
   */
  prepare(prepare: FilterPrepare): FilterBuilder
  /** Declare positional (`in: 'path'`) and named (`in: 'query'`) parameters once. */
  params(specs: readonly FilterParamSpec[]): FilterBuilder
  /** Catalogue description. */
  describe(text: string): FilterBuilder
  /** Advisory item shape this filter understands. */
  appliesTo(kind: FilterAppliesTo): FilterBuilder
  /** Commit to the registry; a duplicate name is a hard error. */
  register(): Filter
}

class FilterBuilderImpl implements FilterBuilder {
  private predicate: FilterPredicate | undefined
  private prepass: FilterPrepare | undefined
  private specs: FilterParamSpec[] | undefined
  private description: string | undefined
  private appliesToKind: FilterAppliesTo | undefined

  constructor(
    private readonly name: string,
    private readonly origin: object,
  ) {
    assertFilterName(name, filterOp(`filter://${name}`))
  }

  when(predicate: FilterPredicate): FilterBuilder {
    if (typeof predicate !== 'function') {
      throw new TypeError(`filter '${this.name}': .when() needs a predicate function`)
    }
    if (this.prepass) {
      throw new TypeError(
        `filter '${this.name}': .when() and .prepare() are mutually exclusive — use one`,
      )
    }
    this.predicate = predicate
    return this
  }

  prepare(prepare: FilterPrepare): FilterBuilder {
    if (typeof prepare !== 'function') {
      throw new TypeError(`filter '${this.name}': .prepare() needs a hook function`)
    }
    if (this.predicate) {
      throw new TypeError(
        `filter '${this.name}': .when() and .prepare() are mutually exclusive — use one`,
      )
    }
    this.prepass = prepare
    return this
  }

  params(specs: readonly FilterParamSpec[]): FilterBuilder {
    if (!Array.isArray(specs)) {
      throw new TypeError(`filter '${this.name}': .params() needs an array of param specs`)
    }
    this.specs = [...specs]
    return this
  }

  describe(text: string): FilterBuilder {
    this.description = text
    return this
  }

  appliesTo(kind: FilterAppliesTo): FilterBuilder {
    this.appliesToKind = kind
    return this
  }

  register(): Filter {
    const metadata = {
      name: this.name,
      ...(this.description === undefined ? {} : { description: this.description }),
      ...(this.appliesToKind === undefined ? {} : { appliesTo: this.appliesToKind }),
      ...(this.specs === undefined ? {} : { params: Object.freeze([...this.specs]) }),
    }
    if (this.predicate) {
      return filters.register({ ...metadata, when: this.predicate }, this.origin)
    }
    if (this.prepass) {
      return filters.register({ ...metadata, prepare: this.prepass }, this.origin)
    }
    throw new Error(
      `filter '${this.name}' has no predicate — call .when(fn) or .prepare(fn) before .register()`,
    )
  }
}

/**
 * Start a named filter definition:
 *
 * ```ts
 * defineFilter('odd')
 *   .when((ex) => {
 *     const n = itemOf(ex)
 *     return typeof n === 'number' && n % 2 === 1
 *   })
 *   .describe('Keeps odd numbers')
 *   .appliesTo('number')
 *   .register()
 * ```
 */
export function defineFilter(name: string): FilterBuilder {
  return new FilterBuilderImpl(name, {})
}

/** Builder returned by {@link defineFilterAlias}. */
export interface FilterAliasBuilder {
  /** The `filter://…` URI this alias expands to. */
  to(targetUri: string): FilterAliasBuilder
  /** Catalogue description. */
  describe(text: string): FilterAliasBuilder
  /** Commit to the registry; a duplicate name (filter or alias) is a hard error. */
  register(): FilterAliasEntry
}

class FilterAliasBuilderImpl implements FilterAliasBuilder {
  private target: string | undefined
  private description: string | undefined

  constructor(
    private readonly alias: string,
    private readonly origin: object,
  ) {
    assertFilterName(alias, filterOp(`filter://${alias}`))
  }

  to(targetUri: string): FilterAliasBuilder {
    if (typeof targetUri !== 'string') {
      throw new TypeError(`filter alias '${this.alias}': .to() needs a filter:// URI string`)
    }
    // Grammar only: the target name may be a project declaration resolved at step init.
    parseFilterUri(targetUri, filterOp(targetUri))
    this.target = targetUri
    return this
  }

  describe(text: string): FilterAliasBuilder {
    this.description = text
    return this
  }

  register(): FilterAliasEntry {
    if (!this.target) {
      throw new Error(
        `filter alias '${this.alias}' has no target — call .to('filter://…') before .register()`,
      )
    }
    return filters.registerAlias(
      {
        alias: this.alias,
        target: this.target,
        ...(this.description === undefined ? {} : { description: this.description }),
      },
      this.origin,
    )
  }
}

/**
 * Start a filter alias definition — transparent registry indirection in the same namespace:
 *
 * ```ts
 * defineFilterAlias('series-filter')
 *   .to('filter://chapter-longer-than-avg?factor=1.5')
 *   .describe('Keeps chapters > 1.5x average length (series split)')
 *   .register()
 * ```
 */
export function defineFilterAlias(alias: string): FilterAliasBuilder {
  return new FilterAliasBuilderImpl(alias, {})
}

/** In-process registry for named filters and aliases (one shared namespace). */
export class FilterRegistry {
  private readonly entries = new Map<string, Filter>()
  private readonly aliasEntries = new Map<string, FilterAliasEntry>()
  private readonly origins = new Map<string, object>()

  /** Register a filter. Re-registering the same definition (same builder) is a no-op. */
  register(filter: Filter, origin: object): Filter {
    const existing = this.entries.get(filter.name) ?? this.aliasEntries.get(filter.name)
    if (existing) {
      if (this.origins.get(filter.name) === origin) {
        const own = this.entries.get(filter.name)
        if (own) return own
      }
      throw new TypeError(
        `filter '${filter.name}' is already registered; duplicate names are not allowed`,
      )
    }
    const entry = Object.freeze({ ...filter })
    this.entries.set(filter.name, entry)
    this.origins.set(filter.name, origin)
    return entry
  }

  /** Register an alias. Re-registering the same definition (same builder) is a no-op. */
  registerAlias(alias: FilterAliasEntry, origin: object): FilterAliasEntry {
    const existing = this.entries.get(alias.alias) ?? this.aliasEntries.get(alias.alias)
    if (existing) {
      if (this.origins.get(alias.alias) === origin) {
        const own = this.aliasEntries.get(alias.alias)
        if (own) return own
      }
      throw new TypeError(
        `filter '${alias.alias}' is already registered; duplicate names are not allowed`,
      )
    }
    const entry = Object.freeze({ ...alias })
    this.aliasEntries.set(alias.alias, entry)
    this.origins.set(alias.alias, origin)
    return entry
  }

  get(name: string): Filter | undefined {
    return this.entries.get(name)
  }

  alias(name: string): FilterAliasEntry | undefined {
    return this.aliasEntries.get(name)
  }

  has(name: string): boolean {
    return this.entries.has(name) || this.aliasEntries.has(name)
  }

  /** Registered filters in registration order. */
  list(): Filter[] {
    return [...this.entries.values()]
  }

  /** Registered aliases in registration order. */
  listAliases(): FilterAliasEntry[] {
    return [...this.aliasEntries.values()]
  }

  /** Drop every registration. Test helper. */
  reset(): void {
    this.entries.clear()
    this.aliasEntries.clear()
    this.origins.clear()
  }
}

/** Process-wide filter registry. */
export const filters = new FilterRegistry()

/** Every registered filter, in registration order. */
export function listFilters(): Filter[] {
  return filters.list()
}

/** Every registered filter alias, in registration order. */
export function listFilterAliases(): FilterAliasEntry[] {
  return filters.listAliases()
}

/** Drop the registry. Test helper — nothing survives between test files otherwise. */
export function resetFilterRegistry(): void {
  filters.reset()
}
