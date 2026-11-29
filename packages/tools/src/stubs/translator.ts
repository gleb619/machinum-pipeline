import { category, defineTool, itemOf, setVariable, tool, withItem, withMeta } from '@mt/core'

/**
 * Stub translation tool for dry runs.
 * Wraps paragraphs in language markers (e.g., [ru]...[/ru]) instead of actual translation.
 * No API calls, no LLM dependencies.
 */
export const stubTranslator = defineTool<string, string>({
  name: 'stub-translator',
  version: '1.0.0',
  description: 'Dry-run translation stub that wraps text in language markers',
  annotations: [
    tool('TL239', {
      name: 'stub-translator',
      description: 'Dry-run translation stub with language markers.',
      refs: [],
    }),
    category(['stub']),
  ],
  invoke: async (env, _ctx) => {
    const text = itemOf(env) as string
    const translated = text
      .split('\n\n')
      .map((p) => `[ru]${p}[/ru]`)
      .join('\n\n')
    return setVariable(withMeta(withItem(env, translated), { lang: 'ru' }), 'translated', true)
  },
})
