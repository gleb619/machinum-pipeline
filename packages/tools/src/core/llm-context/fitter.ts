import { type LlmClient, createLlmClient } from '../llm-client.js'
import { resolveLlmConfigFromCtx } from '../llm-config.js'
import { readCtx } from '../llm-config.js'
import { LlmContextLengthError } from '../llm-errors.js'
import { type PromptSources, promptSourcesFromCtx, resolvePrompt } from '../llm-prompts.js'
import { resolveContextConfig } from './config.js'
import { fitMessages } from './fit.js'
import { modelContextLimit, parseContextLimits } from './limits.js'
import type { ContextWindowOptions, FitArgs, Fitter } from './types.js'

export function createFitter(options: ContextWindowOptions = {}): Fitter {
  return async (args) => {
    const view = readCtx(args.ctx)
    const meta = args.meta ?? {}
    const userLimits = {
      ...parseContextLimits(view.settings['context.limits']),
      ...parseContextLimits(view.env.MT_CONTEXT_LIMITS),
    }
    // autoLimit comes from the same layered resolution as the budget; probe it
    // first (cheap, pure) so the model table only applies when enabled.
    const autoProbe = resolveContextConfig({
      input: args.input,
      options,
      meta,
      settings: view.settings,
      env: view.env,
      outputReserve: args.outputReserve,
    })
    const cfg = resolveContextConfig({
      input: args.input,
      options,
      meta,
      settings: view.settings,
      env: view.env,
      modelLimit: autoProbe.autoLimit ? modelContextLimit(args.model, userLimits) : undefined,
      outputReserve: args.outputReserve,
    })
    const limit =
      args.limitOverride !== undefined
        ? cfg.limit === null
          ? args.limitOverride
          : Math.min(cfg.limit, args.limitOverride)
        : cfg.limit

    let llm: LlmClient | undefined
    const lazy: LlmClient = {
      chatCompletion: (req) => {
        if (!llm) {
          llm =
            typeof options.llm === 'function'
              ? options.llm(args.ctx, meta)
              : (options.llm ??
                createLlmClient(
                  resolveLlmConfigFromCtx(args.ctx, { tool: options.llmConfig, meta }),
                  args.ctx,
                ))
        }
        return llm.chatCompletion(req)
      },
    }
    const ps = promptSourcesFromCtx(args.ctx, { tool: options.prompts, meta })
    const sources: PromptSources = ps.sources
    const result = await fitMessages(args.messages, {
      limit,
      strategies: cfg.strategies,
      countTokens: options.countTokens,
      preserveSystem: options.preserveSystem,
      preserveLastUser: args.preserveLastUser ?? options.preserveLastUser,
      llm: lazy,
      model: options.model ?? args.model ?? resolveLlmConfigFromCtx(args.ctx, { meta }).model,
      prompt: (name, vars) => resolvePrompt(name, vars, sources, ps.env),
      signal: args.signal,
      lastMessage: args.lastMessage ?? cfg.lastMessage,
      lastMessageMaxWords: options.lastMessageMaxWords,
    })
    if (!result.record.fits && options.onOverflow === 'throw') {
      throw new LlmContextLengthError(
        `Messages still exceed budget after shrinking: ${result.record.after} > ${result.record.budget} tokens`,
      )
    }
    return result
  }
}

export type { FitArgs }
