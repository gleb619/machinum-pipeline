import { DEFAULT_CHUNK_CONCURRENCY, defineStage } from '@mt/core'
import type { Stage } from '@mt/core'
import { countTextTokens } from '../normalization/token-counter.js'
import {
  type ChunkBudget,
  type ChunkMode,
  type SemanticUnit,
  adaptiveSemanticChunks,
  processChunks,
  shouldChunkText,
} from './chunk-processor.js'
import { type StageRunView, toolStageChain } from './stage-chain.js'

export interface ChunkedRunArgs<T> {
  mode: ChunkMode | undefined
  text: string
  /** Lazy: only evaluated for `chunk`/`auto`. */
  budget: () => ChunkBudget | null
  /** One call over the whole text (shrink path, and auto when the text fits). */
  single: () => Promise<T>
  /** One call over a chunk of the text. */
  chunk: (chunkText: string, index: number) => Promise<T>
  merge: (outputs: readonly T[]) => T
  splitUnit?: SemanticUnit
  /** Chunk concurrency; a thunk is resolved only when the chunked path runs. */
  concurrency?: number | (() => number | undefined)
  /** Context used to label the stage events (`budget` -> `split` -> `process` -> `result`). */
  ctx?: StageRunView
  /** Chain name for the stage events. Default `chunks`. */
  chainName?: string
  /** Envelope id for the stage metric rows. */
  exchangeId?: string
}

export interface ChunkedRunResult<T> {
  value: T
  /** Number of chunks processed; 0 when the single-call path ran. */
  chunks: number
  budget?: ChunkBudget
}

interface ChunkedRunState<T> {
  budget: ChunkBudget | null
  chunks: string[]
  value?: T
  chunksDone: number
}

/** The run as named stages, so the split, the per-chunk processing loop and the merge are visible. */
function chunkedRunStages<T>(
  args: ChunkedRunArgs<T>,
): Stage<never, unknown, StageRunView | undefined>[] {
  return [
    defineStage<ChunkedRunState<T>, ChunkedRunState<T>, StageRunView | undefined>(
      'budget',
      (state) => ({
        ...state,
        budget: args.mode === undefined || args.mode === 'shrink' ? null : args.budget(),
      }),
    ),
    defineStage<ChunkedRunState<T>, ChunkedRunState<T>, StageRunView | undefined>(
      'split',
      (state) => {
        const budget = state.budget
        if (!budget) return state
        // `auto` sends text that already fits through the single-call path with no chunk record.
        if (args.mode === 'auto' && !shouldChunkText(args.text, budget)) {
          return { ...state, budget: null }
        }
        return {
          ...state,
          chunks: adaptiveSemanticChunks(args.text, budget, {
            unit: args.splitUnit ?? 'paragraph',
            count: countTextTokens,
          }),
        }
      },
    ),
    defineStage<ChunkedRunState<T>, ChunkedRunState<T>, StageRunView | undefined>(
      'process',
      async (state) => {
        if (state.chunks.length === 0) {
          return { ...state, value: await args.single(), chunksDone: 0 }
        }
        const concurrency =
          typeof args.concurrency === 'function' ? args.concurrency() : args.concurrency
        const value = await processChunks({
          chunks: state.chunks,
          process: args.chunk,
          merge: args.merge,
          concurrency: concurrency ?? DEFAULT_CHUNK_CONCURRENCY,
        })
        return { ...state, value, chunksDone: state.chunks.length }
      },
    ),
    defineStage<ChunkedRunState<T>, ChunkedRunResult<T>, StageRunView | undefined>(
      'result',
      (state) => ({
        value: state.value as T,
        chunks: state.chunksDone,
        ...(state.budget ? { budget: state.budget } : {}),
      }),
    ),
  ]
}

/**
 * Mode dispatcher on top of {@link processChunks}: decides single call vs split -> process ->
 * merge, so every tool states only its prompts (`single` / `chunk`) and a `merge`.
 */
export async function runChunkedText<T>(args: ChunkedRunArgs<T>): Promise<ChunkedRunResult<T>> {
  const chain = toolStageChain<ChunkedRunState<T>, ChunkedRunResult<T>, StageRunView | undefined>(
    args.chainName ?? 'chunks',
    args.ctx,
    args.exchangeId ?? '',
    ...chunkedRunStages(args),
  )
  return chain({ budget: null, chunks: [], chunksDone: 0 }, args.ctx)
}
