import type { FilterContext } from '@mt/core'
import { resolveFilter, toExchange } from '@mt/core'

const DEFAULT_CTX = {
  run: { global: { env: {}, settings: {} } },
} as unknown as FilterContext

/**
 * Evaluate a builtin through the real registry (URI parse + param coercion included), so
 * tests exercise the same path the engine does. Builtin predicates are synchronous.
 */
export function keeps(
  uri: string,
  item: unknown,
  id = 'ex-1',
  ctx: FilterContext = DEFAULT_CTX,
): boolean {
  const { filter, params } = resolveFilter(uri)
  let predicate = 'when' in filter ? filter.when : undefined
  if (predicate === undefined) {
    if (!('prepare' in filter)) {
      throw new Error(`builtin filter '${uri}' has neither a predicate nor a prepare hook`)
    }
    const prepared = filter.prepare((async function* () {})(), params, ctx)
    if (prepared instanceof Promise) {
      throw new Error(`builtin filter '${uri}' returned an asynchronous predicate`)
    }
    predicate = prepared
  }
  const decision = predicate(toExchange({ id, item }), params, ctx)
  if (typeof decision !== 'boolean') {
    throw new Error(`builtin filter '${uri}' did not return a synchronous boolean`)
  }
  return decision
}
