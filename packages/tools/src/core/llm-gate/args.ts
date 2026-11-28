import { itemArg, variableArg } from '@mt/core'
import type { ToolArg } from '@mt/core'
import { VAR_CONTEXT, VAR_CONTEXT_WINDOW, VAR_LLM, VAR_PROMPTS } from '../llm-config.js'
import { VAR_LLM_USAGE } from './slots.js'

/**
 * Declared `ToolArg` set of an LLM gate: every gate runs the same slots, so it reads the same
 * item + config layers and publishes the same variables. `flag` is the gate's `metaFlags` key,
 * published as a variable by `emit`; `extra` adds tool-specific rows.
 */
export function gateArgs(
  itemDescription: string,
  flag: string,
  extra: readonly ToolArg[] = [],
): ToolArg[] {
  return [
    itemArg({ type: 'object', description: itemDescription }),
    variableArg({
      name: VAR_LLM,
      type: 'object',
      description: 'LLM config layer (provider, model, baseUrl, keys) below the call input',
    }),
    variableArg({
      name: VAR_PROMPTS,
      type: 'object',
      description:
        'prompt template overrides (name -> text or `@file`), incl. the correction prompt',
    }),
    variableArg({
      name: VAR_CONTEXT,
      type: 'object',
      description: 'context budget/strategies used by the `fit` slot',
    }),
    variableArg({
      name: VAR_LLM_USAGE,
      type: 'object',
      direction: 'out',
      description: 'usage of all gate calls (prompt/completion/total tokens, calls, cached)',
    }),
    variableArg({
      name: VAR_CONTEXT_WINDOW,
      type: 'object',
      direction: 'out',
      description: 'fit record (before/after/budget) when the `fit` slot shrank messages',
    }),
    variableArg({
      name: flag,
      type: 'boolean',
      direction: 'out',
      description: 'flag published by `emit` identifying the gate run',
    }),
    ...extra,
  ]
}
