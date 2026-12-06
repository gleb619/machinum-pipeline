import { annotate, category, defineComposableTool, defineStage, tool, useCase } from '@mt/core'
import type { ComposableTool, Exchange, Stage, Tool, ToolArg, ToolContext } from '@mt/core'
import { toolStageChain } from '../stage-chain.js'
import { gateArgs } from './args.js'
import { llmCall, llmEmit, llmFit, llmParse, llmPrepare } from './slots.js'
import type { GateInput, GateOutput, GateSlot, LlmGateOptions } from './types.js'

// constants-allow: single-use structural order of the gate slots
const SLOT_ORDER = [
  'prepare',
  'fit',
  'call',
  'parse',
  'emit',
] as const satisfies readonly GateSlot[]

/** One stage per gate slot, in execution order; the chain is what makes each phase interceptable. */
function slotStages(
  slots: ComposableTool<unknown, unknown, GateSlot>['slots'],
): Stage<Exchange<unknown>, Exchange<unknown>, ToolContext>[] {
  return SLOT_ORDER.map((slot) =>
    defineStage<Exchange<unknown>, Exchange<unknown>, ToolContext>(slot, (env, ctx) =>
      (slots[slot] as Tool<unknown, unknown>).invoke(env, ctx),
    ),
  )
}

/**
 * Run the slot sequence as a `wrap()` chain so prompt assembly (`prepare`), context fit (`fit`),
 * the LLM call and parse/validate each get their own metric row and error attribution. Rebuilt on
 * `.with()` so a swapped slot stays staged.
 */
function stagedGate<I, O>(
  gate: ComposableTool<I, O, GateSlot>,
  name: string,
): ComposableTool<I, O, GateSlot> {
  return {
    ...gate,
    async invoke(env, ctx) {
      const chain = toolStageChain<Exchange<unknown>, Exchange<unknown>, ToolContext>(
        name,
        ctx,
        env.id,
        ...slotStages(gate.slots),
      )
      return (await chain(env, ctx)) as Exchange<O>
    },
    with(overrides) {
      return stagedGate(gate.with(overrides), name)
    },
  }
}

/**
 * Attach declared args to a gate. `defineComposableTool` builds its Tool without an `args` option,
 * so the declaration is set on the built tool and re-set on every `.with()` derivative (each
 * override rebuilds the tool object and would otherwise drop it).
 */
function withDeclaredArgs<I, O>(
  gate: ComposableTool<I, O, GateSlot>,
  args: readonly ToolArg[],
): ComposableTool<I, O, GateSlot> {
  const declared = Object.freeze([...args])
  const derive = gate.with.bind(gate)
  return {
    ...gate,
    args: declared,
    with: (overrides) => withDeclaredArgs(derive(overrides), args),
  }
}

/**
 * LLM gate = composable tool with slots `prepare -> fit -> call -> parse -> emit`.
 * Swap any part: `gate.with({ call: mockLlmCall(['ok']) })`, `gate.with({ fit: myFit })`.
 */
export function createLlmGate<I = GateInput, O = GateOutput>(
  opts: LlmGateOptions<I, O>,
): ComposableTool<I, O, GateSlot> {
  const gate = stagedGate(
    defineComposableTool<I, O, GateSlot>({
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
    }),
    opts.name,
  )
  return opts.args ? withDeclaredArgs(gate, opts.args) : gate
}

/** Generic gate: GateInput in, chat-completion shaped output (+ `json`). */
export const llmGate = annotate(
  createLlmGate<GateInput, GateOutput>({
    name: 'llm-gate',
    description:
      'Generic LLM gate with swappable slots prepare/fit/call/parse/emit. Provider, model, prompts and context budget are configurable (see docs/steering/tools.md).',
    metaFlags: { llmGate: true },
    args: gateArgs(
      '`prompt` / `messages` (+ `systemPrompt`, `promptName`, `vars`), `model`, `temperature`, `maxTokens`, `responseFormat`, `llm` / `context` overrides',
      'llmGate',
    ),
  }),
  tool('TL216', {
    name: 'llm-gate',
    description: 'Generic LLM gate with swappable prepare/fit/call/parse/emit slots.',
    refs: ['UC033'],
  }),
  useCase('UC033'),
  category(['llm', 'pipeline']),
)
