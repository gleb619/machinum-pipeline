import type { FilterContext } from '@mt/core'
import { resolveFilter, toExchange } from '@mt/core'

const ctx = {} as FilterContext

/**
 * Evaluate a builtin through the real registry (URI parse + param coercion included), so
 * tests exercise the same path the engine does. Builtin predicates are synchronous.
 */
export function keeps(uri: string, item: unknown, id = 'ex-1'): boolean {
  const { filter, params } = resolveFilter(uri)
  const decision = filter.when(toExchange({ id, item }), params, ctx)
  if (typeof decision !== 'boolean') {
    throw new Error(`builtin filter '${uri}' did not return a synchronous boolean`)
  }
  return decision
}
