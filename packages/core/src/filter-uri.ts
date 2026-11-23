import type { ParsedFilterUri } from './types.js'
import { registry } from './uri.js'

/**
 * `filter://` grammar — the one parse module behind both the DSL sub-source handling
 * (`.subflow('filter://…')`) and the filter registry (`resolveFilter()` / `tryResolveFilter()`).
 *
 * ```text
 * filter://<name>[/<param>…][?<key>=<value>[&<key>=<value>]…]
 * ```
 *
 * Path segments are positional parameters in the order the filter declares them; `..`
 * ranges are positional values (`filter://between/1..10`); query keys are named options
 * (`filter://no-repetition?min=8`). Grammar errors are definition-time `TypeError`s
 * prefixed with the op label, mirroring `batchOp()` in `dsl.ts`.
 */

/** Bare filter name grammar: `^[a-z][a-z0-9-]*$`. */
export const FILTER_NAME_PATTERN = /^[a-z][a-z0-9-]*$/

/** A `from..to` positional range value, shared with the param coercion in the registry. */
export const FILTER_RANGE_PATTERN = /^(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)$/

/** Definition-time label of the filter form, used in every error message. */
export function filterOp(uri: string): string {
  return `.subflow('${uri}')`
}

/** Reject a name that does not match {@link FILTER_NAME_PATTERN}. */
export function assertFilterName(name: string, op: string): void {
  if (typeof name !== 'string' || !FILTER_NAME_PATTERN.test(name)) {
    throw new TypeError(
      `${op}: invalid filter name '${String(name)}' — expected lowercase kebab-case, e.g. 'odd'`,
    )
  }
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** The `from..to` value of a single positional range param, or `undefined`. */
function positionalRange(params: readonly string[]): { from: number; to: number } | undefined {
  if (params.length !== 1) return undefined
  const value = params[0]
  if (value === undefined) return undefined
  const match = FILTER_RANGE_PATTERN.exec(value)
  if (!match) return undefined
  return { from: Number(match[1]), to: Number(match[2]) }
}

/**
 * Parse `filter://<name>[/<param>…][?<key>=<value>…]`.
 *
 * Returns the decoded positional `params`, the convenient `range` when the URI carries a
 * single `from..to` positional value, and the decoded query options. Filter-specific
 * validation (declared param count, types, unknown keys) happens in the registry, because
 * only a registered filter knows its parameter specs.
 */
export function parseFilterUri(uri: string, op: string = filterOp(uri)): ParsedFilterUri {
  const parsed = registry.parse(uri)
  if (parsed.scheme !== 'filter') {
    throw new TypeError(`${op}: expected a filter:// URI, got '${uri}'`)
  }
  const name = parsed.host
  assertFilterName(name, op)
  const params = parsed.path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map(decodeSegment)
  const range = positionalRange(params)
  return {
    name,
    params,
    ...(range === undefined ? {} : { range }),
    query: parsed.query,
    uri: parsed.raw,
  }
}
