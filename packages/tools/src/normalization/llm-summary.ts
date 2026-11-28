import { defineTool, getVariable, itemArg, setVariables, variableArg } from '@mt/core'
import type { SchemaDocLlmCall, SchemaDocLlmOptions } from './schema/llm.js'
import { type SummaryChunkOptions, createSummaryTool } from './schema/summary.js'

export interface LlmSummaryToolOptions
  extends Omit<SchemaDocLlmOptions, 'call'>,
    SummaryChunkOptions {
  /** LLM backend (e.g. `pickLlmTool().schemaCall`). */
  call: SchemaDocLlmCall
  /** `false` -> pass-through (keeps the heuristic summary). Default: true. */
  enabled?: boolean
}

/**
 * LLM summary (`createSummaryTool`) that, for every chapter the LLM could not summarise
 * (`summaryLlm.fallbackUsed`), swaps in the heuristic summary from `heuristicSummaryTool`
 * (variable `heuristicSummaryByItem`). Run it after `heuristicSummaryTool`.
 */
export function createLlmSummaryWithFallback(options: LlmSummaryToolOptions) {
  const { enabled = true, ...llmOptions } = options
  const inner = createSummaryTool(llmOptions)
  return defineTool<string | string[], string | string[]>({
    name: enabled ? 'llm-summary-with-fallback' : 'llm-summary-off',
    version: '1.2.0',
    description: enabled
      ? 'LLM summary through the picked backend; heuristic summary on fallback. Supports shrink/chunk/auto modes.'
      : 'Pass-through (LLM summary disabled).',
    args: [
      itemArg({ type: 'string', description: 'chapter text to summarise' }),
      variableArg({
        name: 'summary',
        type: 'string',
        direction: 'out',
        description: 'LLM summary (or heuristic fallback) set as an output variable',
      }),
      variableArg({
        name: 'summaryByItem',
        type: 'array',
        direction: 'out',
        description: 'per-item summaries set as an output variable',
      }),
      variableArg({
        name: 'summaryLlm',
        type: 'object',
        description:
          'LLM attempt metadata from the summary step; `fallbackUsed` triggers the heuristic fallback',
      }),
      variableArg({
        name: 'heuristicSummaryByItem',
        type: 'array',
        description: 'heuristic summaries from heuristicSummaryTool, used as the fallback',
      }),
    ],
    async invoke(env, ctx) {
      if (!enabled) return env
      const out = await inner.invoke(env as never, ctx)
      const failed = getVariable<{ fallbackUsed?: boolean }>(out, 'summaryLlm')?.fallbackUsed
      if (!failed) return out as never
      const heuristic = getVariable<string[]>(out, 'heuristicSummaryByItem') ?? []
      return setVariables(out, { summaryByItem: heuristic, summary: heuristic[0] }) as never
    },
  })
}
