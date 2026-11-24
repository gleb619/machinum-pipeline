import type { Envelope } from '../../types.js'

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
