import type { Exchange, ToolContext } from '@mt/core'
import type { LlmJsonSchema, LlmMessage } from '../../core/llm-client.js'
import { OpenAiCompatClient } from '../../core/llm-client.js'
import { resolveProcessLlm } from '../../core/llm-install.js'
import { chatCompletionSingle } from '../../core/openrouter-tool.js'
import type { ChatCompletionInput, ChatCompletionOutput } from '../../core/openrouter-tool.js'
import { exField } from '../fields.js'

export const DEFAULT_LLM_MODEL = 'openai/gpt-4o-mini'
export const DEFAULT_MAX_ATTEMPTS = 3
export const DEFAULT_ROUTER_URL = 'http://localhost:7777'

/**
 * Custom LLM backend for the schema-doc tools: replaces the router-proxy request with the
 * caller's own backend (an LLM gate, a mock, ...). It receives the request the proxy would
 * have got and returns the same answer shape.
 */
export type SchemaDocLlmCall = (
  input: ChatCompletionInput,
  ctx: ToolContext,
) => Promise<ChatCompletionOutput>

/**
 * LLM knobs shared by every schema-doc extraction tool. Prompts are templates:
 * `{{name}}` placeholders are rendered per chapter (see `renderPrompt`).
 */
export interface SchemaDocLlmOptions {
  model?: string
  temperature?: number
  maxTokens?: number
  systemPrompt?: string
  userPrompt?: string
  /** Loop-guard budget: LLM calls per chapter before the deterministic fallback. */
  maxAttempts?: number
  routerUrl?: string
  /** Strict JSON-schema output contract; the reply content is a JSON object. */
  responseSchema?: Record<string, unknown>
  /** Name sent with `responseSchema`. Default `'response'`. */
  responseSchemaName?: string
  /** Custom LLM backend; when set, the router proxy is not called. */
  call?: SchemaDocLlmCall
}

export type PromptValidation<T> = { ok: true; value: T } | { ok: false; reason: string }

export interface PromptRetryOptions<T> extends SchemaDocLlmOptions {
  systemPrompt: string
  userPrompt: string
  validate: (content: string) => PromptValidation<T>
}

export interface PromptRetryResult<T> {
  ok: boolean
  value?: T
  content: string
  attempts: number
  failures: string[]
  lastFailure?: string
  model?: string
  tokens: number
}

/**
 * Sends one user message with a system prompt through the OpenRouter proxy (or through the
 * custom backend given as `options.call`) and re-prompts with rejection feedback until
 * `validate` accepts the answer.
 *
 * Never throws: transport errors and rejected answers are recorded as failures,
 * and the caller falls back to its deterministic parse after `maxAttempts`.
 */
export async function runPromptWithRetry<T>(
  ctx: ToolContext,
  options: PromptRetryOptions<T>,
): Promise<PromptRetryResult<T>> {
  const routerUrl = options.routerUrl ?? ctx.run?.global?.routerUrl ?? DEFAULT_ROUTER_URL
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS))
  // Backend: explicit `call` wins; otherwise the process-level pick (installed mock,
  // or the MT_LLM_TOOL backend) applies; falling back to the router proxy.
  const processLlm = options.call ? undefined : resolveProcessLlm()
  const call = options.call ?? processLlm?.schemaCall
  const requestModel = options.model ?? processLlm?.model ?? DEFAULT_LLM_MODEL

  let prompt = options.userPrompt
  let content = ''
  let tokens = 0
  let model: string | undefined
  let attempts = 0
  const failures: string[] = []

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attempts = attempt
    const chatInput: ChatCompletionInput = {
      messages: [{ role: 'user', content: prompt }],
      model: requestModel,
      systemPrompt: options.systemPrompt,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      ...(options.responseSchema ? { responseFormat: 'json' as const } : {}),
    }

    try {
      const result = call
        ? await call(chatInput, ctx)
        : options.responseSchema
          ? await chatCompletionWithSchema(chatInput, routerUrl, {
              name: options.responseSchemaName ?? 'response',
              schema: options.responseSchema,
            })
          : await chatCompletionSingle(chatInput, routerUrl)
      tokens += result.tokens
      model = result.model
      content = result.content.trim()

      if (!content) {
        failures.push('the response was empty')
      } else {
        const validated = options.validate(content)
        if (validated.ok) {
          return {
            ok: true,
            value: validated.value,
            content,
            attempts,
            failures,
            model,
            tokens,
          }
        }
        failures.push(validated.reason)
      }
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }

    prompt = withFeedback(options.userPrompt, attempt, maxAttempts, failures[failures.length - 1])
  }

  return {
    ok: false,
    content,
    attempts,
    failures,
    lastFailure: failures[failures.length - 1],
    model,
    tokens,
  }
}

async function chatCompletionWithSchema(
  input: ChatCompletionInput,
  routerUrl: string,
  jsonSchema: LlmJsonSchema,
): Promise<ChatCompletionOutput> {
  const messages: LlmMessage[] = []
  if (input.systemPrompt) messages.push({ role: 'system', content: input.systemPrompt })
  messages.push(...input.messages)
  const client = new OpenAiCompatClient({ baseUrl: routerUrl, chatPath: '/api/chat/completions' })
  const res = await client.chatCompletion({
    model: input.model ?? DEFAULT_LLM_MODEL,
    messages,
    temperature: input.temperature,
    maxTokens: input.maxTokens,
    jsonSchema,
  })
  return {
    content: res.content,
    model: res.model,
    tokens: res.usage.totalTokens,
    promptTokens: res.usage.promptTokens,
    completionTokens: res.usage.completionTokens,
    finishReason: res.finishReason,
  }
}

function withFeedback(userPrompt: string, attempt: number, maxAttempts: number, reason?: string) {
  return [
    userPrompt,
    '',
    `Your previous answer was rejected (attempt ${attempt} of ${maxAttempts}): ${reason ?? 'unknown reason'}`,
    'Answer again, fixing exactly that, and reply with the required format only.',
  ].join('\n')
}

/** Per-tool LLM diagnostics written into variable `<key>Llm`. */
export interface LlmAttemptMeta {
  attempts: number
  tokens: number
  model?: string
  fallbackUsed: boolean
  lastFailure?: string
}

export function attemptMeta(results: PromptRetryResult<unknown>[]): LlmAttemptMeta {
  const failed = results.filter((result) => !result.ok)
  return {
    attempts: results.reduce((total, result) => total + result.attempts, 0),
    tokens: results.reduce((total, result) => total + result.tokens, 0),
    model: results[0]?.model,
    fallbackUsed: failed.length > 0,
    lastFailure: failed[failed.length - 1]?.lastFailure,
  }
}

/**
 * Resolves effective options: tool defaults < tool options < variable `schemaDocLlm`
 * < variables `<key>Prompt` / `<key>SystemPrompt` per-envelope overrides.
 */
export function resolveLlmOptions(
  toolOptions: SchemaDocLlmOptions,
  ex: Pick<Exchange<unknown>, 'meta' | 'variables'>,
  key: string,
): SchemaDocLlmOptions {
  const fromMeta = pickOptions(exField(ex, 'schemaDocLlm'))
  const prompt = exField(ex, `${key}Prompt`)
  const systemPrompt = exField(ex, `${key}SystemPrompt`)

  const resolved: SchemaDocLlmOptions = { ...toolOptions, ...fromMeta }
  if (typeof prompt === 'string') {
    resolved.userPrompt = prompt
  }
  if (typeof systemPrompt === 'string') {
    resolved.systemPrompt = systemPrompt
  }
  return resolved
}

function pickOptions(value: unknown): SchemaDocLlmOptions {
  if (!value || typeof value !== 'object') {
    return {}
  }
  const source = value as Record<string, unknown>
  const options: SchemaDocLlmOptions = {}
  if (typeof source.model === 'string') options.model = source.model
  if (typeof source.temperature === 'number') options.temperature = source.temperature
  if (typeof source.maxTokens === 'number') options.maxTokens = source.maxTokens
  if (typeof source.maxAttempts === 'number') options.maxAttempts = source.maxAttempts
  if (typeof source.routerUrl === 'string') options.routerUrl = source.routerUrl
  if (typeof source.systemPrompt === 'string') options.systemPrompt = source.systemPrompt
  if (typeof source.userPrompt === 'string') options.userPrompt = source.userPrompt
  return options
}
