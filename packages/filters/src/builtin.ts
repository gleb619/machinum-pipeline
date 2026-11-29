import type {
  Annotation,
  Exchange,
  Filter,
  FilterAliasEntry,
  FilterAppliesTo,
  FilterParamSpec,
  FilterParams,
  FilterPredicate,
  FilterPrepare,
} from '@mt/core'
import {
  annotate,
  defineFilter,
  defineFilterAlias,
  filter as filterAnnotation,
  itemOf,
} from '@mt/core'

/** One `from..to` range parameter value after registry coercion. */
export interface NumericRange {
  readonly from: number
  readonly to: number
}

/** Metadata every builtin filter declares, whether stateless or stateful. */
interface BuiltinFilterCommon {
  /** `FT###` annotation id — unique across `@mt/filters`. */
  readonly id: string
  /** Registry key (`filter://<name>`) — lowercase kebab-case. */
  readonly name: string
  readonly description: string
  readonly appliesTo: FilterAppliesTo
  readonly params?: readonly FilterParamSpec[]
}

/**
 * Everything a builtin filter declares at definition time. Exactly one of `when` /
 * `prepare` — a stateless predicate or a stateful pre-pass deriving one.
 */
export type BuiltinFilterOptions = BuiltinFilterCommon &
  ({ readonly when: FilterPredicate } | { readonly prepare: FilterPrepare })

/**
 * Everything a builtin filter alias declares at definition time.
 */
export interface BuiltinFilterAliasOptions {
  /** `FT###` annotation id — unique across `@mt/filters`. */
  readonly id: string
  /** Alias name (`filter://<alias>`). */
  readonly alias: string
  /** The `filter://…` URI the alias expands to. */
  readonly target: string
  readonly description: string
}

/**
 * A registered builtin plus the metadata the catalogue reads.
 *
 * The annotation is attached to this definition record rather than the registry entry:
 * `@mt/core` freezes every registered filter, and annotations cannot be attached to a
 * frozen object.
 */
export interface BuiltinFilterDefinition {
  readonly name: string
  readonly uri: string
  readonly filter: Filter
  readonly annotation: Annotation
}

/** A registered builtin alias plus the metadata the catalogue reads. */
export interface BuiltinFilterAliasDefinition {
  readonly name: string
  readonly alias: string
  readonly uri: string
  readonly target: string
  readonly entry: FilterAliasEntry
  readonly annotation: Annotation
}

/**
 * Register one builtin filter and seal its `FT###` annotation. Every builtin in this
 * package goes through this helper so registration and catalogue metadata never drift.
 */
export function defineBuiltinFilter(options: BuiltinFilterOptions): BuiltinFilterDefinition {
  let builder = defineFilter(options.name)
  if (options.params !== undefined) builder = builder.params(options.params)
  builder = builder.describe(options.description).appliesTo(options.appliesTo)
  const registered =
    'prepare' in options
      ? builder.prepare(options.prepare).register()
      : builder.when(options.when).register()

  const uri = `filter://${options.name}`
  const annotation = filterAnnotation(options.id, {
    name: options.name,
    description: options.description,
    refs: [uri],
    meta: {
      uri,
      appliesTo: options.appliesTo,
      params: (options.params ?? []).map((spec) => ({
        name: spec.name,
        in: spec.in,
        type: spec.type,
      })),
    },
  })
  const definition = annotate(
    { name: options.name, uri, filter: registered, annotation },
    annotation,
  )
  return Object.freeze(definition)
}

/**
 * Register one builtin alias (transparent registry indirection in the filter namespace) and
 * seal its `FT###` annotation, like {@link defineBuiltinFilter} does for filters.
 */
export function defineBuiltinFilterAlias(
  options: BuiltinFilterAliasOptions,
): BuiltinFilterAliasDefinition {
  const entry = defineFilterAlias(options.alias)
    .to(options.target)
    .describe(options.description)
    .register()

  const uri = `filter://${options.alias}`
  const annotation = filterAnnotation(options.id, {
    name: options.alias,
    description: options.description,
    refs: [options.target],
    meta: { uri, alias: options.alias, target: options.target },
  })
  const definition = annotate(
    {
      name: options.alias,
      alias: options.alias,
      uri,
      target: options.target,
      entry,
      annotation,
    },
    annotation,
  )
  return Object.freeze(definition)
}

/** The string payload, or `undefined` when the item is not a string. */
export function stringItem(ex: Readonly<Exchange<unknown>>): string | undefined {
  const item = itemOf(ex)
  return typeof item === 'string' ? item : undefined
}

/** The numeric payload, or `undefined` when the item is not a finite number. */
export function numericItem(ex: Readonly<Exchange<unknown>>): number | undefined {
  const item = itemOf(ex)
  return typeof item === 'number' && Number.isFinite(item) ? item : undefined
}

/** Read a coerced number param; the registry guarantees it, direct calls get a clear error. */
export function numberParam(params: FilterParams, name: string): number {
  const value = params[name]
  if (typeof value !== 'number') {
    throw new TypeError(`filter parameter '${name}' must be a number`)
  }
  return value
}

/** Read a coerced string param. */
export function stringParam(params: FilterParams, name: string): string {
  const value = params[name]
  if (typeof value !== 'string') {
    throw new TypeError(`filter parameter '${name}' must be a string`)
  }
  return value
}

/** Read a coerced `from..to` range param. */
export function rangeParam(params: FilterParams, name: string): NumericRange {
  const value = params[name]
  if (typeof value !== 'object') {
    throw new TypeError(`filter parameter '${name}' must be a range like '1..10'`)
  }
  return value
}
