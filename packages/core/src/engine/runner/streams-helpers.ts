import { DEFAULT_BATCH_SIZE } from '../../constants.js'
import {
  BATCH_MEMBERS_VARIABLE,
  ITEM_VARIABLE,
  batchMembersOf,
  createExchange,
  hashableVariables,
  itemOf,
  mergeVariables,
  newExchangeId,
  sourceSpanOf,
  toExchange,
  withBatchMembers,
  withSourceSpan,
} from '../../exchange.js'
import type { GlobalContext } from '../../types.js'
import type { Envelope, ExchangeInput } from '../../types.js'
import type { EnvelopeStream, PreparedInput, SourceCursor } from './types.js'

/**
 * Stream of a single envelope — the input handed to a forked child pipeline.
 */
export async function* singleEnvelope(env: Envelope<unknown>): EnvelopeStream {
  yield env
}

/**
 * Clone a parent envelope for one parallel fork branch.
 *
 * `structuredClone` preserves the object graph, so the payload (an `ITEM_VARIABLE` value) is cloned
 * with it and branches cannot observe each other's in-place mutations.
 */
export function cloneEnvelopeForFork(env: Envelope<unknown>): Envelope<unknown> {
  return structuredClone(env)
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
 * The payload variable holds the array, so plain (non-batch-aware) tools and `flatMap` see the group.
 * The member envelopes ride along in the ephemeral `batchMembers` variable so a batch scope
 * can restore each one with its own `meta` + variables.
 *
 * The package covers the whole member range, so its source span starts at the first member. Only a
 * tumbling package completes its last member; a sliding window reuses members in the next package,
 * so it completes nothing.
 */
export function toBatchEnvelope(
  group: Envelope<unknown>[],
  options: { slide?: boolean } = {},
): Envelope<unknown> {
  const items = group.map((env) => itemOf(env))
  // Variables merge across the group (later wins on name+qualifier clash); meta is the first item's.
  const batch = withBatchMembers(
    createExchange(items, {
      id: newExchangeId('batch-'),
      items,
      meta: group[0]?.meta ?? {},
      variables: mergeVariables(group),
    }),
    group,
  )
  const first = group[0] ? sourceSpanOf(group[0]) : undefined
  if (!first) return batch
  const lastMember = group.at(-1)
  const lastSpan = lastMember ? sourceSpanOf(lastMember) : undefined
  return withSourceSpan(batch, {
    from: first.from,
    through: options.slide === true ? null : (lastSpan?.through ?? null),
  })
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
 *
 * Every child covers the parent's source span, but only the last child completes it — the ones
 * before it have a sibling still to come.
 */
export function* fanOut(
  env: Envelope<unknown>,
  items: readonly unknown[],
): Generator<Envelope<unknown>> {
  const variables = env.variables.filter(
    (v) => v.name !== ITEM_VARIABLE && v.name !== BATCH_MEMBERS_VARIABLE,
  )
  const span = sourceSpanOf(env)
  for (const [index, item] of items.entries()) {
    const child = createExchange(item, {
      id: `${env.id}.${index}`,
      meta: { ...env.meta, parentId: env.id },
      variables,
    })
    const last = index === items.length - 1
    yield span
      ? withSourceSpan(child, { from: span.from, through: last ? span.through : null })
      : child
  }
}

/**
 * Re-stamp a 1 → N output sequence (a fork branch, a splitter) like {@link fanOut}: every output
 * covers the input's span, but only the last one completes it — an earlier output's siblings have
 * not reached the target yet.
 */
export function stampFanOutOutputs(
  input: Envelope<unknown>,
  outputs: readonly Envelope<unknown>[],
): Envelope<unknown>[] {
  const span = sourceSpanOf(input)
  if (!span) return [...outputs]
  return outputs.map((output, index) =>
    withSourceSpan(output, {
      from: span.from,
      through: index === outputs.length - 1 ? span.through : null,
    }),
  )
}

/**
 * Tag every envelope a source yields with its own ordinal — the unit `source.resume(cursor)`
 * counts. The span is what lets the target advance the cursor in whole source items after a
 * fan-out.
 */
export function tagSourceSpans(source: EnvelopeStream, cursor: SourceCursor): EnvelopeStream {
  return (async function* () {
    for await (const env of source) {
      const ordinal = cursor.pulled
      cursor.pulled += 1
      yield withSourceSpan(env, { from: ordinal, through: ordinal })
    }
  })()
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
    item: itemOf(ex),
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

      yield toBatchEnvelope(group, { slide })
      group = slide ? group.slice(1) : []
    }

    if (!slide && group.length > 0) {
      yield toBatchEnvelope(group, { slide })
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
