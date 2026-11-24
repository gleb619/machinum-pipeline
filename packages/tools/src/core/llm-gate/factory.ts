import { annotate, category, defineComposableTool, tool, useCase } from '@mt/core'
import type { ComposableTool, Tool } from '@mt/core'
import { llmCall, llmEmit, llmFit, llmParse, llmPrepare } from './slots.js'
import type { GateInput, GateOutput, GateSlot, LlmGateOptions } from './types.js'

/**
 * LLM gate = composable tool with slots `prepare -> fit -> call -> parse -> emit`.
 * Swap any part: `gate.with({ call: mockLlmCall(['ok']) })`, `gate.with({ fit: myFit })`.
 */
export function createLlmGate<I = GateInput, O = GateOutput>(
  opts: LlmGateOptions<I, O>,
): ComposableTool<I, O, GateSlot> {
  return defineComposableTool<I, O, GateSlot>({
    name: opts.name,
    version: opts.version ?? '1.0.0',
    description:
      opts.description ??
      'LLM gate: prepare (prompts) -> fit (context window) -> call (LlmClient) -> parse -> emit.',
    slots: {
      prepare: llmPrepare(opts) as Tool<unknown, unknown>,
      fit: llmFit(opts) as Tool<unknown, unknown>,
      call: llmCall(opts) as Tool<unknown, unknown>,
      parse: llmParse(opts) as Tool<unknown, unknown>,
      emit: llmEmit(opts) as Tool<unknown, unknown>,
    },
  })
}

/** Generic gate: GateInput in, chat-completion shaped output (+ `json`). */
export const llmGate = annotate(
  createLlmGate<GateInput, GateOutput>({
    name: 'llm-gate',
    description:
      'Generic LLM gate with swappable slots prepare/fit/call/parse/emit. Provider, model, prompts and context budget are configurable (see docs/steering/tools.md).',
    metaFlags: { llmGate: true },
  }),
  tool('TL216', {
    name: 'llm-gate',
    description: 'Generic LLM gate with swappable prepare/fit/call/parse/emit slots.',
    refs: ['UC033'],
  }),
  useCase('UC033'),
  category(['llm', 'pipeline']),
)
