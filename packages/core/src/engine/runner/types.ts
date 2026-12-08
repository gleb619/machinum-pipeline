import type { CheckpointNode, Envelope, SourceSpan, Target } from '../../types.js'

/**
 * A stream of envelopes flowing through pipeline steps.
 */
export type EnvelopeStream = AsyncIterable<Envelope<unknown>>

/** Replayable view of an upstream stream, handed to a stateful filter's `prepare` hook. */
export interface PreparedInput {
  /** Envelopes pulled by the hook; every one is buffered for replay. */
  readonly input: AsyncIterable<Envelope<unknown>>
  /** Buffered prefix followed by the live tail; what the filter loop consumes. */
  replay(): AsyncIterable<Envelope<unknown>>
}

/**
 * Source-position bookkeeping of one pipeline level, shared by its `source` and `target` steps.
 * The cursor counts SOURCE ITEMS: a fan-out turns one item into many outputs, and only the last
 * of them completes the item.
 */
export interface SourceCursor {
  /** Checkpoint node of this pipeline level; carries the persisted cursor. */
  node: CheckpointNode
  /** Absolute cursor the source started or resumed at (0 for a fresh start). */
  start: number
  /** Envelopes this attempt's source yielded so far. */
  pulled: number
  /** False when the level has no `source` step (a nested transform pipeline). */
  active: boolean
}

/** One open target, with the cursor bookkeeping a durable commit may clamp. */
export interface OpenTarget {
  target: Target<unknown>
  node: CheckpointNode
  stepId: string
  /** Absolute source cursor the target opened at: the position its clamp falls back to. */
  sourceStart: number
  /** Output writes durably committed before this attempt (the staging alignment count). */
  baseWrites: number
  /** Output writes this attempt committed successfully (in-memory count, published on close). */
  writes: number
  /**
   * Source span of every output pulled for this target, in write order (`null` = untagged).
   * Empty when the target has no `checkpoint()`: nothing is durable before `close()`, so the
   * cursor stays at `sourceStart` and resume replays.
   */
  spans: Array<SourceSpan | null>
  /** Leading `spans` entries already durably committed and dropped. */
  trimmed: number
}
