import { defineTool } from '@mt/core'
import type { LlmRequest, LlmResponse } from '../llm-client.js'
import { mapEnv } from './helpers.js'
import { runLlmCall } from './slots.js'
import type { GateState, MockLlmCall, MockLlmClient, MockSource } from './types.js'

/** Scripted client: array (last answer repeats when exhausted) or function. Errors are thrown. */
export function mockLlmClient(source: MockSource = ['mock']): MockLlmClient {
  const calls: LlmRequest[] = []
  return {
    calls,
    async chatCompletion(req) {
      const i = calls.length
      calls.push(req)
      const answer =
        typeof source === 'function'
          ? await source(req, i)
          : (source[Math.min(i, source.length - 1)] ?? 'mock')
      if (answer instanceof Error) throw answer
      const partial: Partial<LlmResponse> =
        typeof answer === 'string' ? { content: answer } : answer
      const content = partial.content ?? ''
      const promptTokens = Math.ceil(req.messages.reduce((n, m) => n + m.content.length, 0) / 4)
      const completionTokens = Math.ceil(content.length / 4)
      return {
        content,
        model: partial.model ?? req.model,
        usage: partial.usage ?? {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        },
        finishReason: partial.finishReason ?? 'stop',
      }
    },
  }
}

/**
 * Drop-in `call` slot that never touches the network:
 * `gate.with({ call: mockLlmCall(['answer 1', 'answer 2']) })` or `mockLlmCall((req) => ...)`.
 */
export function mockLlmCall(
  source: MockSource = ['mock'],
  options: { shrinkOnContextError?: boolean | number } = {},
): MockLlmCall {
  const client = mockLlmClient(source)
  const tool = defineTool<GateState, GateState>({
    name: 'mock-llm-call',
    version: '1.0.0',
    description: 'Mock `call` slot: scripted LLM answers, no network.',
    async invoke(env) {
      return mapEnv(env, (state) =>
        runLlmCall(state, (req) => client.chatCompletion(req), options.shrinkOnContextError),
      )
    },
  })
  return Object.assign(tool, { calls: client.calls })
}
