import type { ReportedTerm, ToolContext } from '@mt/core'
import { LlmError } from '../../core/llm-errors.js'
import type { SchemaDocLlmCall } from '../schema/llm.js'
import type { TranslateWorkMode } from '../translation-prompt.js'
import { parseReply } from '../translation-reply.js'
import { DEFAULT_TRANSLATE_MAX_TOKENS } from './config.js'
import { debugDump } from './debug.js'

/**
 * One LLM call for a (system, user) prompt pair, returning the raw model content. A reply cut
 * off at `maxTokens` throws a retryable {@link LlmError}; thinking models need a larger budget.
 */
export async function askRawContent(
  call: SchemaDocLlmCall,
  system: string,
  user: string,
  ctx: ToolContext,
  maxTokens: number = DEFAULT_TRANSLATE_MAX_TOKENS,
): Promise<string> {
  const res = await call(
    {
      systemPrompt: system,
      messages: [{ role: 'user', content: user }],
      temperature: 0.2,
      maxTokens,
    },
    ctx,
  )
  if (res.finishReason === 'length' || res.content.trim() === '') {
    debugDump(
      undefined,
      'llm-meta',
      JSON.stringify({
        finishReason: res.finishReason ?? null,
        contentLength: res.content.length,
        promptTokens: res.promptTokens,
        completionTokens: res.completionTokens,
        maxTokens,
        systemChars: system.length,
        userChars: user.length,
      }),
    )
  }
  if (res.finishReason === 'length') {
    throw new LlmError('translation reply truncated at maxTokens (finishReason: length)', {
      retryable: true,
    })
  }
  // A thinking model that spends its whole budget on reasoning returns an empty `content` with
  // a normal stop reason. Treating that as a successful reply produced a blank "translation"
  // that only surfaced later as a confusing line-parity error.
  if (res.content.trim() === '') {
    throw new LlmError(
      `empty translation reply (finishReason: ${res.finishReason ?? 'unknown'}, completionTokens: ${res.completionTokens})`,
      { retryable: true },
    )
  }
  return res.content
}

/**
 * One LLM call for a (system, user) prompt pair. `mode: 'plain'` (default) returns the cleaned
 * reply as before; other modes parse the structured reply (xml/properties) and join the
 * translated lines with `\n`; a reply with missing/duplicate ids/keys throws a retryable
 * {@link TranslationReplyParseError}.
 *
 * `onTerms` receives the `<terms>` report of the reply ({@link parseReply}) — the only place the
 * block still exists, since the returned text has it removed.
 */
export async function ask(
  call: SchemaDocLlmCall,
  system: string,
  user: string,
  ctx: ToolContext,
  mode: TranslateWorkMode = 'plain',
  maxTokens: number = DEFAULT_TRANSLATE_MAX_TOKENS,
  onTerms?: (terms: readonly ReportedTerm[]) => void,
): Promise<string> {
  const content = await askRawContent(call, system, user, ctx, maxTokens)
  const parsed = parseReply(content, mode)
  onTerms?.(parsed.terms)
  return parsed.clean
}
