import { extractPropertiesEntries, extractXmlResultEntries } from '../core/prompt-blocks.js'
import type { PromptValidation } from '../normalization/schema/llm.js'

// The numbered-block plumbing shared by the three proofreading flavours: how texts become a
// model payload and how an answer becomes blocks again. Pure string work, no LLM.

/** One numbered text block: `<id>` (XML) or `key` (properties) plus its text. */
export interface ResultBlock {
  id: number
  text: string
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Wraps `<result>` fragments into a `<results>` document. */
export function wrapResults(fragments: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<results>\n${fragments.join('\n')}\n</results>`
}

/** A `<results>` document of `<result>` blocks; `tag` is the payload element. */
export function buildResultsXml(
  items: readonly string[],
  firstId = 1,
  tag: 'text' | 'proofread' = 'text',
): string {
  return wrapResults(
    items.map(
      (text, index) =>
        `  <result>\n    <id>${firstId + index}</id>\n    <${tag}>${escapeXml(text)}</${tag}>\n  </result>`,
    ),
  )
}

export function parseResultBlocks(xml: string, tag: 'text' | 'proofread'): ResultBlock[] {
  // tolerant block extraction lives in the shared prompt-blocks module (same engine the
  // translation reply parser uses); proofread only adds entity unescaping and the id sort.
  return extractXmlResultEntries(xml, tag)
    .map((e) => ({ id: e.key, text: unescapeXml(e.value).trimEnd() }))
    .sort((a, b) => a.id - b.id)
}

/** The answer blocks of the XML flavours (`<proofread>` entries). */
export function parseProofreadAnswer(content: string): ResultBlock[] {
  return parseResultBlocks(content, 'proofread')
}

export function toResultMap(blocks: readonly ResultBlock[]): Map<number, string> {
  const map = new Map<number, string>()
  for (const block of blocks) {
    map.set(block.id, block.text)
  }
  return map
}

/** Rejects an answer that misses an id or carries an empty value for it. */
export function validateProofreadBlocks(
  content: string,
  expectedIds: readonly number[],
  parse: (content: string) => ResultBlock[],
): PromptValidation<Map<number, string>> {
  const map = toResultMap(parse(content))
  const missing = expectedIds.filter((id) => !map.has(id))
  if (missing.length > 0) {
    return { ok: false, reason: `missing proofread for ids ${missing.join(', ')}` }
  }
  const empty = expectedIds.filter((id) => (map.get(id) ?? '').trim() === '')
  if (empty.length > 0) {
    return { ok: false, reason: `empty proofread for ids ${empty.join(', ')}` }
  }
  return { ok: true, value: map }
}

/** The proofread value of every paragraph, falling back to the original text. */
export function proofreadParagraphs(
  paragraphs: readonly string[],
  proofread: Map<number, string>,
): string[] {
  return paragraphs.map((original, index) => {
    const id = index + 1
    return proofread.has(id) ? (proofread.get(id) ?? original) : original
  })
}

export function escapeProperties(text: string): string {
  return text.replace(/\\\\/g, '\\\\\\\\').replace(/\n/g, '\\n').replace(/=/g, '\\=')
}

export function parsePropertiesBlock(content: string): ResultBlock[] {
  // shared tolerant `N=value` extraction (with the Java-properties value unescaping the
  // proofread properties format uses); keys stay in document order.
  return extractPropertiesEntries(content, { unescape: true }).map((e) => ({
    id: e.key,
    text: e.value,
  }))
}
