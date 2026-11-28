import type { FilterContext } from '@mt/core'
import { resolveFilter, toExchange } from '@mt/core'

const ctx = {} as FilterContext

/**
 * Evaluate a builtin through the real registry (URI parse + param coercion included), so
 * tests exercise the same path the engine does. Builtin predicates are synchronous.
 */
export function keeps(uri: string, item: unknown, id = 'ex-1'): boolean {
  const { filter, params } = resolveFilter(uri)
  // Builtin predicates are stateless: only the `when` arm of the Filter union applies here.
  if (!('when' in filter)) {
    throw new Error(`builtin filter '${uri}' is not a stateless predicate`)
  }
  const decision = filter.when(toExchange({ id, item }), params, ctx)
  if (typeof decision !== 'boolean') {
    throw new Error(`builtin filter '${uri}' did not return a synchronous boolean`)
  }
  return decision
}
