import {
  category,
  defineTool,
  itemArg,
  itemOf,
  setVariable,
  setVariables,
  tool,
  variableArg,
} from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { TOKEN_ENCODING } from '@mt/core'
import { get_encoding } from 'tiktoken'

/** Variables written by the token counters. */
export const VAR_TOKEN_COUNT = 'tokenCount'
export const VAR_TOKEN_COUNTS = 'tokenCounts'

// constants-allow: value derived from runtime/module state
const ENCODING = TOKEN_ENCODING

type Encoder = ReturnType<typeof get_encoding>

/**
 * Counts tokens in a string envelope item using tiktoken (cl100k_base).
 * Adds `tokenCount` to the envelope meta.
 *
 * Simple variant: creates and frees the encoder on every call — clean each
 * time, no shared state, safe for retries and parallel runs.
 */
export const tokenCounter = defineTool<string, string>({
  name: 'token-counter',
  version: '1.0.0',
  description:
    'Counts tokens in a string envelope item using tiktoken (cl100k_base). Adds `tokenCount` to the envelope meta. Creates/frees the encoder per call.',
  args: [
    itemArg({ type: 'string', description: 'text to count tokens in' }),
    variableArg({
      name: 'tokenCount',
      type: 'number',
      direction: 'out',
      description: 'token count set as an output variable',
    }),
  ],
  annotations: [
    tool('TL242', {
      name: 'token-counter',
      description: 'Counts tokens with a per-call tiktoken encoder.',
      refs: [],
    }),
    category(['statistics']),
  ],
  async invoke(env: Exchange<string>, _ctx: ToolContext): Promise<Exchange<string>> {
    const encoder = get_encoding(ENCODING)
    try {
      const tokenCount = encoder.encode(itemOf(env)).length
      return setVariable(env, VAR_TOKEN_COUNT, tokenCount)
    } finally {
      encoder.free()
    }
  },
})

/**
 * Batch-optimized token counter. Designed for batch packages (a child of
 * `.subflow('batch://?size=N', pipe)`): opens one encoder per package invoke and frees it in
 * `finally` — exactly one create/free cycle per package.
 *
 * Adds `tokenCounts` (per-item) and `tokenCount` (batch total) to the meta.
 */
export const tokenCounterBatch = defineTool<string, string>({
  name: 'token-counter-batch',
  version: '1.0.0',
  description:
    'Counts tokens for a batch package (`items` of a batch:// child) using tiktoken (cl100k_base). One encoder create/free per package. Adds `tokenCounts` (per item) and `tokenCount` (package total) to the envelope meta.',
  args: [
    itemArg({ type: 'string', description: 'batch items text to count tokens in' }),
    variableArg({
      name: 'tokenCounts',
      type: 'array',
      direction: 'out',
      description: 'per-item token counts set as an output variable',
    }),
    variableArg({
      name: 'tokenCount',
      type: 'number',
      direction: 'out',
      description: 'package total token count set as an output variable',
    }),
  ],
  annotations: [
    tool('TL243', {
      name: 'token-counter-batch',
      description: 'Counts tokens for a batch with one encoder per invoke.',
      refs: [],
    }),
    category(['statistics']),
  ],
  async invoke(env: Exchange<string>, _ctx: ToolContext): Promise<Exchange<string>> {
    const items: string[] = env.items ?? [itemOf(env)]
    const encoder = get_encoding(ENCODING)
    try {
      const tokenCounts = items.map((text) => encoder.encode(text).length)
      return setVariables(env, {
        [VAR_TOKEN_COUNTS]: tokenCounts,
        [VAR_TOKEN_COUNT]: tokenCounts.reduce((sum, n) => sum + n, 0),
      })
    } finally {
      encoder.free()
    }
  },
})

let cachedEncoder: Encoder | undefined
let cachedEncoderExitHookInstalled = false

function getCachedEncoder(): Encoder {
  if (!cachedEncoder) {
    cachedEncoder = get_encoding(ENCODING)
  }
  if (!cachedEncoderExitHookInstalled) {
    cachedEncoderExitHookInstalled = true
    process.on('exit', () => {
      cachedEncoder?.free()
      cachedEncoder = undefined
    })
  }
  return cachedEncoder
}

/**
 * Batch-optimized token counter with a process-lifetime cached encoder.
 * Reuses one encoder across all invocations and frees it on process exit —
 * exactly one create/free cycle per process. Use for large runs where
 * per-batch encoder construction dominates.
 *
 * Adds `tokenCounts` (per-item) and `tokenCount` (batch total) to the meta.
 */
export const tokenCounterBatchCached = defineTool<string, string>({
  name: 'token-counter-batch-cached',
  version: '1.0.0',
  description:
    'Counts tokens for a batch package (`items` of a batch:// child) using tiktoken (cl100k_base). Reuses one encoder process-wide, freed on process exit. Adds `tokenCounts` (per item) and `tokenCount` (package total) to the envelope meta.',
  args: [
    itemArg({ type: 'string', description: 'batch items text to count tokens in' }),
    variableArg({
      name: 'tokenCounts',
      type: 'array',
      direction: 'out',
      description: 'per-item token counts set as an output variable',
    }),
    variableArg({
      name: 'tokenCount',
      type: 'number',
      direction: 'out',
      description: 'package total token count set as an output variable',
    }),
  ],
  annotations: [
    tool('TL244', {
      name: 'token-counter-batch-cached',
      description: 'Counts batch tokens with a process-wide cached encoder.',
      refs: [],
    }),
    category(['statistics']),
  ],
  async invoke(env: Exchange<string>, _ctx: ToolContext): Promise<Exchange<string>> {
    const items: string[] = env.items ?? [itemOf(env)]
    const encoder = getCachedEncoder()
    const tokenCounts = items.map((text) => encoder.encode(text).length)
    return setVariables(env, {
      [VAR_TOKEN_COUNTS]: tokenCounts,
      [VAR_TOKEN_COUNT]: tokenCounts.reduce((sum, n) => sum + n, 0),
    })
  },
})

/**
 * Token count for plain text using the process-wide cached encoder (cl100k_base).
 * Shared by LLM context-window management.
 */
export function countTextTokens(text: string): number {
  return getCachedEncoder().encode(text).length
}
