import { ITEM_VARIABLE, replaceVariable, setVariable, withMeta } from '../../exchange.js'
import type { Envelope, Exchange, ExchangeMeta, RunnerSeed } from '../../types.js'
import type { EnvelopeStream } from './types.js'

/**
 * Seed wiring for the graph "Run" sheet: apply caller-supplied `args` + JSON `input` to the
 * first exchange produced by the root source of a fresh run.
 *
 * Kept as a stream wrapper (never a pipeline mutation) so resume/cursor logic and repeated
 * runs of the same exported pipeline object see the original source unchanged.
 */

/** Input object keys that change how the seed is interpreted; anything else = `{ item: input }`. */
const KNOWN_INPUT_KEYS = new Set(['item', 'meta', 'variables'])

interface NormalizedSeed {
  variables: Array<[string, unknown]>
  meta?: ExchangeMeta
  item?: { value: unknown }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * `variables` accepts a flat `{ name: value }` map (the documented shape) or an array of
 * `{ name, value }` entries. Everything else contributes nothing.
 */
function variableEntries(value: unknown): Array<[string, unknown]> {
  if (isPlainObject(value)) return Object.entries(value)
  if (!Array.isArray(value)) return []
  const out: Array<[string, unknown]> = []
  for (const entry of value) {
    if (isPlainObject(entry) && typeof entry.name === 'string') {
      out.push([entry.name, entry.value])
    }
  }
  return out
}

/** Normalize the seed once; non-object / unknown-key input degrades to `{ item: input }`. */
export function normalizeSeed(seed: RunnerSeed): NormalizedSeed {
  const variables: Array<[string, unknown]> = Object.entries(seed.args ?? {})
  const normalized: NormalizedSeed = { variables }
  if (seed.input === undefined) return normalized

  const input = seed.input
  let metaValue: unknown
  let itemValue: unknown
  let hasItem = false
  let hasKnownKey = false

  if (isPlainObject(input)) {
    for (const key of Object.keys(input)) {
      if (KNOWN_INPUT_KEYS.has(key)) hasKnownKey = true
    }
    if (hasKnownKey) {
      variables.push(...variableEntries(input.variables))
      metaValue = input.meta
      if (Object.hasOwn(input, 'item')) {
        hasItem = true
        itemValue = input.item
      }
    }
  }

  if (!hasKnownKey) {
    normalized.item = { value: input }
    return normalized
  }
  if (isPlainObject(metaValue)) normalized.meta = metaValue as ExchangeMeta
  if (hasItem) normalized.item = { value: itemValue }
  return normalized
}

/**
 * Apply a normalized seed to one exchange: `args` + `input.variables` become non-ephemeral
 * `new` variables, `input.meta` merges over the source meta, `input.item` replaces the
 * payload (and drops a stale batch `items` list). Never touches `id`.
 */
export function applySeed<T>(exchange: Exchange<T>, seed: NormalizedSeed): Exchange<unknown> {
  let out: Exchange<unknown> = exchange as Exchange<unknown>
  for (const [name, value] of seed.variables) out = setVariable(out, name, value)
  if (seed.meta) out = withMeta(out, seed.meta)
  if (seed.item) {
    const replaced = replaceVariable(out, ITEM_VARIABLE, seed.item.value)
    const { items: _items, ...rest } = replaced
    out = rest
  }
  return out
}

/** Wrap a root-source stream so only its first envelope carries the seed. */
export function seedFirstEnvelope(stream: EnvelopeStream, seed: RunnerSeed): EnvelopeStream {
  const normalized = normalizeSeed(seed)
  return (async function* () {
    let first = true
    for await (const env of stream) {
      if (first) {
        first = false
        yield applySeed(env, normalized)
        continue
      }
      yield env
    }
  })()
}
