import { defineTool, itemOf, setVariables, withItem } from '@mt/core'
import type { Tool } from '@mt/core'
import {
  type LlmClient,
  type LlmMessage,
  type LlmRequest,
  type LlmResponse,
  createLlmClient,
} from '../llm-client.js'
import {
  type LlmConfigLayer,
  VAR_CONTEXT_WINDOW,
  exchangeConfigBag,
  resolveLlmConfigFromCtx,
} from '../llm-config.js'
import { createFitter } from '../llm-context.js'
import { LlmContextLengthError, LlmParseError } from '../llm-errors.js'
import { type PromptSources, promptSourcesFromCtx, resolvePrompt } from '../llm-prompts.js'
import { addUsage, extractJson, mapEnv, shrinkAttempts, zeroUsage } from './helpers.js'
import type { GateInput, GateOutput, GateState, LlmGateOptions } from './types.js'

/** Variable names published by `emit`. */
export const VAR_LLM_USAGE = 'llmUsage'

/** `prepare`: tool input -> GateState with a fully resolved LlmRequest (prompts + model). */
export function llmPrepare<I, O>(opts: LlmGateOptions<I, O>): Tool<I, GateState<I>> {
  return defineTool<I, GateState<I>>({
    name: `${opts.name}:prepare`,
    version: opts.version ?? '1.0.0',
    description: 'Resolves prompts (overridable templates) and request parameters.',
    async invoke(env, ctx) {
      const ps = promptSourcesFromCtx(ctx, { tool: opts.prompts, meta: exchangeConfigBag(env) })
      return mapEnv(env, async (input) => {
        const g = (opts.normalize ? opts.normalize(input) : input) as GateInput
        const vars = g.vars ?? {}
        const messages: LlmMessage[] = []
        const sys =
          g.systemPrompt ??
          (g.systemPromptName
            ? resolvePrompt(g.systemPromptName, vars, ps.sources, ps.env)
            : undefined)
        if (sys) messages.push({ role: 'system', content: sys })
        if (g.messages) messages.push(...g.messages)
        const user =
          g.prompt ??
          (g.promptName ? resolvePrompt(g.promptName, vars, ps.sources, ps.env) : undefined)
        if (user !== undefined) messages.push({ role: 'user', content: user })

        const llmLayer: LlmConfigLayer = { ...g.llm, ...(g.model ? { model: g.model } : {}) }
        const cfg = resolveLlmConfigFromCtx(ctx, {
          input: llmLayer,
          tool: opts.llm,
          defaults: opts.llmDefaults,
          meta: exchangeConfigBag(env),
        })
        const request: LlmRequest = {
          messages,
          model: cfg.model,
          ...(g.temperature !== undefined || cfg.temperature !== undefined
            ? { temperature: g.temperature ?? cfg.temperature }
            : {}),
          ...(g.maxTokens !== undefined || cfg.maxTokens !== undefined
            ? { maxTokens: g.maxTokens ?? cfg.maxTokens }
            : {}),
          ...(cfg.reasoningEffort !== undefined ? { reasoningEffort: cfg.reasoningEffort } : {}),
          ...((g.responseFormat ?? opts.responseFormat)
            ? { responseFormat: g.responseFormat ?? opts.responseFormat }
            : {}),
        }
        return { input, llmLayer, request, usage: zeroUsage() } satisfies GateState<I>
      })
    },
  })
}

/** `fit`: shrink `request.messages` to the configured token budget (no-op without a budget). */
export function llmFit<I, O>(opts: LlmGateOptions<I, O>): Tool<GateState<I>, GateState<I>> {
  const fitter = createFitter(opts.context)
  return defineTool<GateState<I>, GateState<I>>({
    name: `${opts.name}:fit`,
    version: opts.version ?? '1.0.0',
    description: 'Fits messages into the context budget (strategies: see llm-context).',
    async invoke(env, ctx) {
      return mapEnv(env, async (state) => {
        const request = state.request
        if (!request) return state
        const g = state.input as GateInput
        const run = (messages: LlmMessage[], limitOverride?: number): ReturnType<typeof fitter> =>
          fitter({
            messages,
            ctx,
            meta: exchangeConfigBag(env),
            input: g.context,
            model: request.model,
            outputReserve: request.maxTokens,
            limitOverride,
          })
        const { messages, record } = await run(request.messages)
        const refit: GateState<I>['refit'] = async (st, factor) => {
          const cur = st.request
          if (!cur) return undefined
          const probe = await run(cur.messages, Number.MAX_SAFE_INTEGER)
          const target = Math.max(1, Math.floor(probe.record.before * factor))
          const r = await run(cur.messages, target)
          if (r.record.after >= r.record.before) return undefined
          return { request: { ...cur, messages: r.messages }, fit: r.record }
        }
        return {
          ...state,
          request: { ...request, messages },
          fit: record.budget === null ? state.fit : [...(state.fit ?? []), record],
          refit,
        }
      })
    },
  })
}

/**
 * Shared call loop: invoke the client, on context-length error optionally refit + retry.
 * Exported so custom/mock `call` slots get identical semantics.
 */
export async function runLlmCall<I>(
  state: GateState<I>,
  invoke: (req: LlmRequest) => Promise<LlmResponse>,
  shrinkOnContextError?: boolean | number,
): Promise<GateState<I>> {
  if (!state.request) throw new Error('llm call slot: state.request missing (did prepare run?)')
  let request = state.request
  let fit = state.fit
  const max = shrinkAttempts(shrinkOnContextError)
  let tries = 0
  for (;;) {
    try {
      const response = await invoke(request)
      return {
        ...state,
        request,
        response,
        fit,
        usage: addUsage(state.usage, response),
        invoke,
      }
    } catch (err) {
      if (!(err instanceof LlmContextLengthError) || !state.refit || tries >= max) throw err
      const shrunk = await state.refit({ ...state, request }, 0.75)
      if (!shrunk) throw err
      tries++
      request = shrunk.request
      fit = [...(fit ?? []), shrunk.fit]
    }
  }
}

/** `call`: send `state.request` through the (decorated) LlmClient. */
export function llmCall<I, O>(opts: LlmGateOptions<I, O>): Tool<GateState<I>, GateState<I>> {
  return defineTool<GateState<I>, GateState<I>>({
    name: `${opts.name}:call`,
    version: opts.version ?? '1.0.0',
    description: 'Calls the LLM (timeout, retry, optional cache; provider from config).',
    async invoke(env, ctx) {
      return mapEnv(env, async (state) => {
        const cfg = resolveLlmConfigFromCtx(ctx, {
          input: state.llmLayer,
          tool: opts.llm,
          defaults: opts.llmDefaults,
          meta: exchangeConfigBag(env),
        })
        const client =
          typeof opts.client === 'function'
            ? opts.client(cfg, ctx)
            : (opts.client ??
              createLlmClient(cfg, ctx, { transport: opts.transport, cache: opts.cache }))
        const streamFn =
          opts.stream && typeof client.chatCompletionStream === 'function'
            ? client.chatCompletionStream
            : undefined
        const invoke = (req: LlmRequest): Promise<LlmResponse> =>
          streamFn
            ? streamFn.call(
                client as LlmClient,
                req,
                opts.onDelta ? (d) => opts.onDelta?.(d, state.input) : undefined,
              )
            : client.chatCompletion(req)
        return runLlmCall(state, invoke, opts.shrinkOnContextError)
      })
    },
  })
}

/** `parse`: JSON mode / custom parser / content validation with bounded corrective retries. */
export function llmParse<I, O>(opts: LlmGateOptions<I, O>): Tool<GateState<I>, GateState<I>> {
  const jsonRetries = opts.jsonRetries ?? 2
  const checkRetries = opts.checkRetries ?? 2
  return defineTool<GateState<I>, GateState<I>>({
    name: `${opts.name}:parse`,
    version: opts.version ?? '1.0.0',
    description:
      'Parses/validates output; on failure re-asks with a corrective message carrying the rejection reason.',
    async invoke(env, ctx) {
      const ps = promptSourcesFromCtx(ctx, { tool: opts.prompts, meta: exchangeConfigBag(env) })
      return mapEnv(env, async (state) => {
        const wantsJson =
          state.request?.responseFormat === 'json' || !!(opts.parse || opts.validate)
        const check = opts.check
        const wantsCheck = typeof check === 'function'
        if ((!wantsJson && !wantsCheck) || !state.response || !state.request) return state
        let cur = state
        const parser = opts.parse ?? extractJson
        for (let attempt = 0; ; attempt++) {
          const content = (cur.response as LlmResponse).content
          // Which failure are we correcting: content validation or JSON parse/validate.
          let correctionName = 'json.correction'
          let retries = jsonRetries
          try {
            if (wantsCheck) {
              correctionName = 'validation.correction'
              retries = checkRetries
              await check(content, cur.input)
            }
            let json = cur.json
            if (wantsJson) {
              correctionName = 'json.correction'
              retries = jsonRetries
              json = parser(content)
              if (opts.validate) json = opts.validate(json)
            }
            return { ...cur, ...(wantsJson ? { json } : {}) }
          } catch (err) {
            const reason = err instanceof Error ? err.message : String(err)
            if (attempt >= retries || !cur.invoke) {
              const what =
                correctionName === 'validation.correction'
                  ? 'Validation rejected'
                  : 'Could not parse'
              throw new LlmParseError(
                `${what} model output after ${attempt + 1} attempt(s): ${reason}`,
                content,
                { cause: err },
              )
            }
            const correction = resolvePrompt(
              correctionName,
              { error: reason },
              ps.sources as PromptSources,
              ps.env,
            )
            const request: LlmRequest = {
              ...(cur.request as LlmRequest),
              messages: [
                ...(cur.request as LlmRequest).messages,
                { role: 'assistant', content },
                { role: 'user', content: correction },
              ],
            }
            const response = await cur.invoke(request)
            cur = {
              ...cur,
              request,
              response,
              usage: addUsage(cur.usage, response),
              feedback: reason,
            }
          }
        }
      })
    },
  })
}

function defaultOutput<I>(state: GateState<I>): GateOutput {
  const r = state.response
  if (!r) throw new Error('llm emit slot: state.response missing (did call run?)')
  return {
    content: r.content,
    model: r.model,
    tokens: r.usage.totalTokens,
    promptTokens: r.usage.promptTokens,
    completionTokens: r.usage.completionTokens,
    finishReason: r.finishReason,
    ...(state.json !== undefined ? { json: state.json } : {}),
  }
}

/** `emit`: GateState -> tool output; records the `llmUsage` and `contextWindow` variables. */
export function llmEmit<I, O>(opts: LlmGateOptions<I, O>): Tool<GateState<I>, O> {
  return defineTool<GateState<I>, O>({
    name: `${opts.name}:emit`,
    version: opts.version ?? '1.0.0',
    description: 'Shapes the final output and records usage/context metadata.',
    async invoke(env) {
      const states = env.items ?? [itemOf(env)]
      const results = states.map((s) =>
        opts.toOutput ? opts.toOutput(s, s.input) : (defaultOutput(s) as unknown as O),
      )
      const usage = zeroUsage()
      for (const s of states) {
        usage.promptTokens += s.usage.promptTokens
        usage.completionTokens += s.usage.completionTokens
        usage.totalTokens += s.usage.totalTokens
        usage.calls += s.usage.calls
        usage.cached += s.usage.cached
        if (s.usage.costUsd !== undefined) usage.costUsd = (usage.costUsd ?? 0) + s.usage.costUsd
      }
      const fits = states.map((s) => s.fit)
      const published: Record<string, unknown> = {
        ...opts.metaFlags,
        count: results.length,
        [VAR_LLM_USAGE]: usage,
      }
      if (fits.some((f) => f && f.length > 0)) {
        const last = fits.map((f) => f?.[f.length - 1])
        published[VAR_CONTEXT_WINDOW] = env.items ? last : last[0]
      }
      const out = withItem(env, (env.items ? results : results[0]) as O)
      return setVariables(out, published)
    },
  })
}
