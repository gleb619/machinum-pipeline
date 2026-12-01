import type { Tool, ToolArg, ToolContext } from '@mt/core'
import type {
  LlmClient,
  LlmMessage,
  LlmRequest,
  LlmResponse,
  LlmResponseFormat,
  LlmTransport,
  LlmUsage,
} from '../llm-client.js'
import type { CacheLike } from '../llm-client.js'
import type { LlmConfigLayer, ResolvedLlmConfig } from '../llm-config.js'
import type {
  ContextConfigLayer,
  ContextWindowOptions,
  ContextWindowRecord,
} from '../llm-context.js'

/** Superset of ChatCompletionInput / PromptInput; what `prepare` understands. */
export interface GateInput {
  messages?: LlmMessage[]
  /** User prompt text (single user message). */
  prompt?: string
  /** System prompt text (prepended as a system message). */
  systemPrompt?: string
  /** Named template for the user message (see llm-prompts). */
  promptName?: string
  /** Named template for the system message. */
  systemPromptName?: string
  vars?: Record<string, unknown>
  model?: string
  temperature?: number
  maxTokens?: number
  responseFormat?: LlmResponseFormat
  /** Per-call LLM config overrides (highest precedence). */
  llm?: LlmConfigLayer
  /** Per-call context-window overrides. */
  context?: ContextConfigLayer
}

/**
 * Value that travels between gate slots in `itemOf(env)` (or `env.items` for batches).
 * Custom slots can read/replace any field; keep `request` and `response` coherent.
 */
export interface GateState<In = unknown> {
  input: In
  /** LLM config layer from the call input (model + `input.llm`). */
  llmLayer?: LlmConfigLayer
  request?: LlmRequest
  response?: LlmResponse
  json?: unknown
  fit?: ContextWindowRecord[]
  usage: LlmUsage & { calls: number; cached: number }
  /** Set by `parse` on each corrective retry: the rejection reason injected into the next attempt. */
  feedback?: string
  /** Set by `fit`: re-fit `request` to `factor` x its current token size (shrink-and-retry). */
  refit?: (
    state: GateState<In>,
    factor: number,
  ) => Promise<{ request: LlmRequest; fit: ContextWindowRecord } | undefined>
  /** Set by `call`: lets `parse` re-ask the model (corrective JSON retry). */
  invoke?: (req: LlmRequest) => Promise<LlmResponse>
}

export type GateSlot = 'prepare' | 'fit' | 'call' | 'parse' | 'emit'

export interface LlmGateOptions<I, O> {
  name: string
  version?: string
  description?: string
  /** Tool-level LLM config (below per-call input, above meta/settings/env). */
  llm?: LlmConfigLayer
  /**
   * Preset defaults (below meta/settings, above the generic `MT_LLM_*` env layer): used when
   * no layer above provides the field. Lets a preset pin its own model/endpoint that the user
   * still overrides with a provider-specific env var (`MT_OLLAMA_URL`).
   */
  llmDefaults?: LlmConfigLayer
  /** Prompt template overrides for this tool: `{ name: text | '@file' }`. */
  prompts?: Record<string, string>
  /** Context-window options for the `fit` slot (no budget configured = no-op). */
  context?: ContextWindowOptions
  /** Inject a client (or factory) instead of building one from config. Used as-is (no decorators). */
  client?: LlmClient | ((cfg: ResolvedLlmConfig, ctx: ToolContext | undefined) => LlmClient)
  /** Replace HTTP for the built client (tests). */
  transport?: LlmTransport
  /** Replace the cache for the built client. */
  cache?: CacheLike
  responseFormat?: LlmResponseFormat
  /** JSON-parse corrective retries. Default 2. */
  jsonRetries?: number
  /** Content-validation corrective retries (see `check`). Default 2. */
  checkRetries?: number
  /** Validate/convert parsed JSON; throw to reject (zod `schema.parse` fits). */
  validate?: (json: unknown) => unknown
  /**
   * Validate raw response content; throw to reject — the message (measured feedback, e.g.
   * `parityFeedback`) is injected into the next attempt's prompt (ranobe-tl self-correction).
   */
  check?: (content: string, input: I) => void | Promise<void>
  /** Custom parser for the response content (replaces JSON extraction). */
  parse?: (content: string) => unknown
  /** On context-length error, shrink via the `fit` slot and retry. `true` = 2 attempts. Default off. */
  shrinkOnContextError?: boolean | number
  /**
   * Stream via `client.chatCompletionStream` when the transport supports it
   * (SDK transports); the aggregated result is identical to non-streaming.
   * Falls back to `chatCompletion` otherwise.
   */
  stream?: boolean
  /** Called with each content delta while streaming (and the original input). */
  onDelta?: (delta: string, input: I) => void
  /** Map the tool input to a GateInput. Default: identity. */
  normalize?: (input: I) => GateInput
  /** Map the final state to the tool output. Default: chat-completion shaped output. */
  toOutput?: (state: GateState<I>, input: I) => O
  /** Extra flags published as variables by `emit` (e.g. `{ chatCompletion: true }`). */
  metaFlags?: Record<string, unknown>
  /**
   * Declared Exchange args of the gate (item / meta / variable), shown by
   * `mt tools call <name> --info`. Declare what the slots actually read and publish.
   */
  args?: readonly ToolArg[]
}

/** Default output shape (chat-completion compatible). */
export interface GateOutput {
  content: string
  model: string
  tokens: number
  promptTokens: number
  completionTokens: number
  /** Provider stop reason (`'length'` = cut off at `maxTokens`). */
  finishReason?: string
  /** Parsed JSON when JSON mode / parser / validator is active. */
  json?: unknown
}

export type MockAnswer = string | Partial<LlmResponse> | Error
export type MockSource =
  | MockAnswer[]
  | ((req: LlmRequest, index: number) => MockAnswer | Promise<MockAnswer>)

export interface MockLlmClient extends LlmClient {
  /** Requests received, in order. */
  readonly calls: LlmRequest[]
}

export type MockLlmCall = Tool<GateState, GateState> & { readonly calls: LlmRequest[] }
