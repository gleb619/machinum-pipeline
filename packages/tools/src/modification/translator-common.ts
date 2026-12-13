import { defineTool, itemArg, itemOf, withItem } from '@mt/core'
import type { Exchange, Tool, ToolContext } from '@mt/core'
import { resolveProcessLlm } from '../core/llm-install.js'
import type { TranslateInput, TranslateOutput } from '../core/translate-text.js'

/**
 * Single place where a translator tool is invoked: every default `translate`
 * slot goes through here instead of hand-building envelopes at each call site.
 */
export async function translateVia(
  translator: Tool<TranslateInput, TranslateOutput>,
  req: TranslateInput,
  ex: Exchange<unknown>,
  ctx: ToolContext,
): Promise<TranslateOutput> {
  const res = await translator.invoke(withItem(ex, req), ctx)
  return itemOf(res)
}

export function toTranslateInput(
  text: string,
  input: { targetLang: string; sourceLang?: string },
): TranslateInput {
  return { text, targetLang: input.targetLang, sourceLang: input.sourceLang }
}

/**
 * Default `translate` slot when the caller passed none: resolves the process-level
 * LLM backend at invoke time (installed mock via `defineProcess().install(...)`, or
 * the `MT_LLM_TOOL` backend) and falls back to `fallback` when neither applies.
 */
export function processTranslateSlot(
  fallback: Tool<TranslateInput, TranslateOutput>,
): Tool<TranslateInput, TranslateOutput> {
  return defineTool<TranslateInput, TranslateOutput>({
    name: 'process-llm-translate',
    version: '1.0.0',
    description:
      'Invoke-time translator resolution: installed process LLM mocks / MT_LLM_TOOL, else the default translator.',
    args: [itemArg({ type: 'object', description: 'chapter text for the resolved translator' })],
    async invoke(env, ctx) {
      const translator = resolveProcessLlm()?.translate ?? fallback
      return translator.invoke(env, ctx)
    },
  })
}

/**
 * Split text into paragraphs separated by double-newlines.
 * Preserves the blank-line structure.
 */
export function splitParagraphs(text: string): string[] {
  const raw = text.split(/\n{2,}/)
  return raw.filter((p) => p.trim().length > 0)
}

export async function mapState<A, B>(
  env: Exchange<A>,
  fn: (item: A, index: number) => Promise<B>,
): Promise<Exchange<B>> {
  const items = env.items ?? [itemOf(env)]
  const out: B[] = []
  for (let i = 0; i < items.length; i++) {
    out.push(await fn(items[i] as A, i))
  }
  const next = withItem(env, out[0] as B)
  return env.items ? { ...next, items: out } : next
}
