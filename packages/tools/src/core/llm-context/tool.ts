import { category, defineTool, tool } from '@mt/core'
import { setVariable, withItem } from '@mt/core'
import type { Exchange, Tool, ToolContext } from '@mt/core'
import type { LlmMessage } from '../llm-client.js'
import { VAR_CONTEXT_WINDOW, exchangeConfigBag } from '../llm-config.js'
import { createFitter } from './fitter.js'
import type {
  ContextWindowItem,
  ContextWindowOptions,
  ContextWindowRecord,
} from './types.js'

/**
 * Tool placed before an LLM call: shrinks messages to a token budget with ordered strategies.
 * Records the `contextWindow` variable ({before, after, budget, fits, applied[]}; array for batches).
 */
export function createContextWindow(
  options: ContextWindowOptions & { name?: string } = {},
): Tool<ContextWindowItem, ContextWindowItem> {
  const fit = createFitter(options)
  return defineTool<ContextWindowItem, ContextWindowItem>({
    name: options.name ?? 'context-window',
    version: '1.0.0',
    description:
      'Shrinks chat messages to a token budget using ordered strategies ' +
      '(truncateLines, summarize, dropOldest, ...). Preserves system + last user message. ' +
      'Records the contextWindow variable.',
    annotations: [
      tool('TL211', {
        name: 'context-window',
        description: 'Shrinks chat messages to a token budget.',
        refs: [],
      }),
      category(['llm']),
    ],
    async invoke(
      env: Exchange<ContextWindowItem>,
      ctx: ToolContext,
    ): Promise<Exchange<ContextWindowItem>> {
      const inputs = env.items ?? [env.item]
      const outputs: ContextWindowItem[] = []
      const records: ContextWindowRecord[] = []
      for (const item of inputs) {
        const obj = typeof item === 'string' || Array.isArray(item) ? undefined : item
        const messages: LlmMessage[] =
          typeof item === 'string'
            ? [{ role: 'user', content: item }]
            : Array.isArray(item)
              ? item
              : item.messages
        const { messages: fitted, record } = await fit({
          messages,
          ctx,
          meta: exchangeConfigBag(env),
          input: obj?.context,
          model: obj?.model,
          outputReserve: obj?.maxTokens,
          preserveLastUser: typeof item === 'string' ? false : undefined,
        })
        records.push(record)
        outputs.push(
          typeof item === 'string'
            ? (fitted[0]?.content ?? '')
            : Array.isArray(item)
              ? fitted
              : { ...item, messages: fitted },
        )
      }
      const next = setVariable(
        withItem(env, outputs[0] as ContextWindowItem),
        VAR_CONTEXT_WINDOW,
        env.items ? records : records[0],
      )
      return env.items ? { ...next, items: outputs } : next
    },
  })
}

/** Default instance (budget from `context` variable / mt.json / env). */
export const contextWindow = createContextWindow()
/** Alias of `contextWindow`. */
export const contextShrink = contextWindow
