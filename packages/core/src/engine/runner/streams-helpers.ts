import { DEFAULT_BATCH_SIZE } from '../../constants.js'
import {
  BATCH_MEMBERS_VARIABLE,
  ITEM_VARIABLE,
  batchMembersOf,
  createExchange,
  hashableVariables,
  mergeVariables,
  newExchangeId,
  toExchange,
  withBatchMembers,
} from '../../exchange.js'
import type { GlobalContext } from '../../types.js'
import type { Envelope, ExchangeInput } from '../../types.js'
import type { EnvelopeStream, PreparedInput } from './types.js'

/**
 * Stream of a single envelope — the input handed to a forked child pipeline.
 */
export async function* singleEnvelope(env: Envelope<unknown>): EnvelopeStream {
  yield env
}

/**
 * Clone a parent envelope for one parallel fork branch.
 *
 * `structuredClone` preserves the object graph, but relinking `item` to the cloned `new`
 * `ITEM_VARIABLE` value makes the payload/variable contract explicit: `Object.is(ex.item,
 * itemVariable.value)` stays true, so `toExchange` sees no payload edit. Branches therefore
 * cannot observe each other's in-place mutations.
 */
export function cloneEnvelopeForFork(env: Envelope<unknown>): Envelope<unknown> {
  const clone = structuredClone(env)
  const itemVariable = clone.variables.find(
    (variable) => variable.name === ITEM_VARIABLE && variable.qualifier === 'new',
  )
  if (itemVariable) clone.item = itemVariable.value
  return clone
}

/**
 * Stream of one empty envelope — lets tool-only pipelines run without a source.
 */
export async function* emptyEnvelope(): EnvelopeStream {
  yield createExchange({})
}

/**
 * Drain a stream without emitting its envelopes (targets already consumed it).
 */
export async function drainStream(stream: EnvelopeStream): Promise<void> {
  for await (const _ of stream) {
    // no-op
  }
}

/**
 * Fold a group of envelopes into a single batched envelope.
 * `item` holds the array too, so plain (non-batch-aware) tools and `flatMap` see the group.
 * The member envelopes ride along in the ephemeral `batchMembers` variable so a batch scope
 * can restore each one with its own `meta` + variables.
 */
export function toBatchEnvelope(group: Envelope<unknown>[]): Envelope<unknown> {
  const items = group.map((env) => env.item)
  // Variables merge across the group (later wins on name+qualifier clash); meta is the first item's.
  return withBatchMembers(
    createExchange(items, {
      id: newExchangeId('batch-'),
      items,
      meta: group[0]?.meta ?? {},
      variables: mergeVariables(group),
    }),
    group,
  )
}

/**
 * Normalize every exchange of a stream (loose Source/tool output -> full Exchange) so the engine
 * always sees `id`, `meta` and `variables`.
 */
export async function* normalizeStream(
  source: AsyncIterable<ExchangeInput<unknown>>,
): EnvelopeStream {
  for await (const raw of source) yield toExchange(raw)
}

/**
 * Tee an upstream stream so a `prepare` hook can consume it and the filter loop still sees
 * every envelope, in order. Nothing is pulled until the hook (or the replay loop, when the
 * hook consumes nothing) asks for it, so a hook that ignores its input costs nothing.
 *
 * The hook's iterator is detached: ending it early (a `break` in `for await`) never closes
 * the upstream, it just stops the pre-pass.
 */
export function teeForPrepare(source: AsyncIterable<Envelope<unknown>>): PreparedInput {
  const iterator = source[Symbol.asyncIterator]()
  const buffered: Envelope<unknown>[] = []
  let sourceDone = false

  const pull = async (): Promise<IteratorResult<Envelope<unknown>>> => {
    if (sourceDone) return { done: true, value: undefined }
    const next = await iterator.next()
    if (next.done) sourceDone = true
    return next
  }

  const input: AsyncIterable<Envelope<unknown>> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        const next = await pull()
        if (next.done) return
        buffered.push(next.value)
        yield next.value
      }
    },
  }

  return {
    input,
    async *replay() {
      for (const env of buffered) yield env
      buffered.length = 0
      while (true) {
        const next = await pull()
        if (next.done) return
        yield next.value
      }
    },
  }
}

/** Validate a filter decision; a non-boolean result is an item error. */
export function decodeFilterDecision(
  decision: unknown,
  filterName: string,
): { keep: boolean; reason?: string } {
  if (typeof decision === 'boolean') return { keep: decision }
  if (
    decision !== null &&
    typeof decision === 'object' &&
    typeof (decision as { keep?: unknown }).keep === 'boolean'
  ) {
    const { keep, reason } = decision as { keep: boolean; reason?: string }
    return reason === undefined ? { keep } : { keep, reason }
  }
  throw new TypeError(`filter '${filterName}' returned a non-boolean decision: ${String(decision)}`)
}

/**
 * Fan one exchange out into child envelopes. Used by both `flatmap` and `split`: children inherit
 * the parent's meta + variables (minus the parent item and batch members) and get a fresh id.
 */
export function* fanOut(
  env: Envelope<unknown>,
  items: readonly unknown[],
): Generator<Envelope<unknown>> {
  const variables = env.variables.filter(
    (v) => v.name !== ITEM_VARIABLE && v.name !== BATCH_MEMBERS_VARIABLE,
  )
  let n = 0
  for (const item of items) {
    yield createExchange(item, {
      id: `${env.id}.${n++}`,
      meta: { ...env.meta, parentId: env.id },
      variables,
    })
  }
}

/** Cache-key view of an exchange: volatile `id` and ephemeral variables are excluded. */
export function cacheInput(ex: Envelope<unknown>): unknown {
  // Batch members are an ephemeral variable, so hash them explicitly: batch-aware tools read
  // per-member meta/variables and must not hit another group's cache entry.
  const members = batchMembersOf(ex)?.map((member) => ({
    id: member.id,
    meta: member.meta,
    variables: hashableVariables(member),
  }))
  return {
    item: ex.item,
    items: ex.items,
    meta: ex.meta,
    variables: hashableVariables(ex),
    ...(members ? { members } : {}),
  }
}

/**
 * Resolve a batch step's package size. An explicit `?size=` from the DSL wins; a bare
 * `batch://` defers to the run env `MT_BATCH_SIZE` (process.env > mt.json env >
 * `defineProcess().config({ env })`), then DEFAULT_BATCH_SIZE. A present but invalid env
 * value fails the step loudly instead of silently grouping by 1.
 */
export function resolveBatchSize(raw: unknown, env: Record<string, string> | undefined): number {
  if (raw !== undefined && raw !== null) {
    const size = Number(raw)
    return Number.isFinite(size) && size > 0 ? Math.floor(size) : 1
  }
  const fromEnv = env?.MT_BATCH_SIZE
  if (fromEnv === undefined || fromEnv === '') return DEFAULT_BATCH_SIZE
  const size = Number(fromEnv)
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(
      `batch step: env MT_BATCH_SIZE must be a positive integer, got ${JSON.stringify(fromEnv)}`,
    )
  }
  return size
}

/**
 * Group envelopes by cardinality: tumbling by default (flushes the remainder at end of
 * stream); `slide` moves one item at a time so consecutive groups overlap.
 */
export function groupStream(source: EnvelopeStream, size: number, slide: boolean): EnvelopeStream {
  const groupSize = Number.isFinite(size) && size > 0 ? Math.floor(size) : 1

  return (async function* () {
    let group: Envelope<unknown>[] = []

    for await (const env of source) {
      group.push(env)
      if (group.length < groupSize) continue

      yield toBatchEnvelope(group)
      group = slide ? group.slice(1) : []
    }

    if (!slide && group.length > 0) {
      yield toBatchEnvelope(group)
    }
  })()
}

/**
 * Overlay pipeline-scoped env defaults onto the global context: a default is added to
 * `env` only when the key is absent from both `process.env` and the mt.json env, so
 * real environment variables always win. Returns the input unchanged when there are
 * no defaults. The vault is re-attached non-enumerably (spread alone would drop it).
 */
export function applyEnvDefaults(
  globalContext: GlobalContext,
  envDefaults: Record<string, string> | undefined,
): GlobalContext {
  if (!envDefaults) return globalContext
  const env = { ...globalContext.env }
  for (const [key, value] of Object.entries(envDefaults)) {
    if (key in process.env || key in env) continue
    env[key] = value
  }
  const ctx: GlobalContext = { ...globalContext, env }
  Object.defineProperty(ctx, 'vault', {
    value: globalContext.vault,
    enumerable: false,
    writable: true,
    configurable: true,
  })
  return ctx
}
