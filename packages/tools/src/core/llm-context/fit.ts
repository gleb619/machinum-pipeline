import type { LlmMessage } from '../llm-client.js'
import { LlmContextLengthError } from '../llm-errors.js'
import { resolvePrompt } from '../llm-prompts.js'
import { defaultCountTokens, makeHelpers, truncateLastMessage } from './helpers.js'
import { DEFAULT_STRATEGIES, resolveStrategy } from './strategies.js'
import type { ContextWindowRecord, FitOptions, ShrinkHelpers } from './types.js'

/** Apply strategies in order until the messages fit. Returns new messages + a record. */
export async function fitMessages(
  messages: LlmMessage[],
  options: FitOptions = {},
): Promise<{ messages: LlmMessage[]; record: ContextWindowRecord }> {
  const countTokens = options.countTokens ?? defaultCountTokens
  const notes: string[] = []
  const h = makeHelpers(
    countTokens,
    {
      llm: options.llm,
      model: options.model,
      prompt: options.prompt ?? ((name, vars) => resolvePrompt(name, vars)),
      report: (n) => notes.push(n),
      signal: options.signal,
    },
    options.preserveSystem ?? true,
    options.preserveLastUser ?? true,
  )
  const limit = options.limit ?? null
  // No budget: nothing is measured (before/after stay 0, budget null) and no tokenizer is touched.
  if (limit === null) {
    return { messages, record: { before: 0, after: 0, budget: null, fits: true, applied: [] } }
  }
  const before = h.count(messages)
  const record: ContextWindowRecord = {
    before,
    after: before,
    budget: limit,
    fits: true,
    applied: [],
  }

  let cur = messages
  const strategies = (options.strategies ?? DEFAULT_STRATEGIES).map(resolveStrategy)
  for (const s of strategies) {
    const pre = h.count(cur)
    if (pre <= limit) break
    notes.length = 0
    const next = await s.apply(cur, { limit }, h)
    const post = h.count(next)
    record.applied.push({
      name: s.name,
      before: pre,
      after: post,
      ...(notes.length > 0 ? { note: notes.join('; ') } : {}),
    })
    cur = next
  }

  // Oversize LAST user message: strategies above never touch it (protected), so
  // handle it explicitly per `lastMessage`. The system message is never dropped.
  const lastMessage = options.lastMessage ?? 'off'
  if (lastMessage !== 'off' && h.count(cur) > limit) {
    let lastIdx = -1
    for (let i = cur.length - 1; i >= 0; i--) {
      if (cur[i]?.role === 'user') {
        lastIdx = i
        break
      }
    }
    if (lastIdx >= 0) {
      const rest = h.count(cur.filter((_, i) => i !== lastIdx))
      if (lastMessage === 'error') {
        throw new LlmContextLengthError(
          rest >= limit
            ? `Last user message does not fit the context budget: ${rest} tokens of other messages already exceed the ${limit} token budget`
            : `Last user message alone exceeds the remaining ${Math.max(0, limit - rest)} tokens of the ${limit} token budget`,
        )
      }
      if (rest < limit) {
        const beforeCount = h.count(cur)
        const original = cur[lastIdx] as LlmMessage
        let appliedName = 'truncateLastMessage'
        let content: string | undefined
        if (lastMessage === 'summarize') {
          content = await summarizeLastMessage(original.content, limit - rest, h, options)
          if (content !== undefined) appliedName = 'summarizeLastMessage'
        }
        if (content === undefined) {
          content = truncateLastMessage(original.content, limit - rest, (t) => h.countText(t))
        }
        cur = cur.map((m, i) => (i === lastIdx ? { ...m, content } : m))
        record.applied.push({ name: appliedName, before: beforeCount, after: h.count(cur) })
      }
      // else: even without the last message there is no room; fits stays false.
    }
  }

  record.after = h.count(cur)
  record.fits = record.after <= limit
  return { messages: cur, record }
}

/** Summarize one message via the LLM; returns undefined when impossible so caller can truncate. */
async function summarizeLastMessage(
  text: string,
  budgetTokens: number,
  h: ShrinkHelpers,
  options: FitOptions,
): Promise<string | undefined> {
  if (!h.llm || !h.model) {
    h.report('fallback:no-llm')
    return undefined
  }
  try {
    const maxWords = options.lastMessageMaxWords ?? 200
    const transcript = truncateLastMessage(text, Math.max(64, budgetTokens + 500), (t) =>
      h.countText(t),
    )
    const res = await h.llm.chatCompletion({
      model: h.model,
      temperature: 0,
      messages: [
        { role: 'user', content: h.prompt('context.summarize', { transcript, maxWords }) },
      ],
      signal: h.signal,
    })
    const summary = res.content.trim()
    return summary ? `[Summary]\n${summary}` : undefined
  } catch (err) {
    h.report(`fallback:${err instanceof Error ? err.message : 'error'}`)
    return undefined
  }
}
