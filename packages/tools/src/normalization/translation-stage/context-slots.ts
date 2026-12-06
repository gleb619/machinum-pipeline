import { join } from 'node:path'
import type { ToolContext } from '@mt/core'
import { GLOSSARY_BLOCK_HEADER } from '../../constants.js'
import { parseGlossary } from '../glossary-extractor.js'
import { GLOSSARY_INDEX_FILE, readGlossaryIndex, renderPriorTerms } from '../glossary-index.js'
import { countTextTokens } from '../token-counter.js'
import { loadChapterSummary } from './slots.js'
import { loadChapterEntities, loadChapterVocabulary, readGlossaryOrEmptyText } from './slots.js'
import type { TranslateSlot } from './slots.js'

/**
 * Budget-aware descriptor of one prompt-context slot of the chapter body translator.
 *
 * A slot renders one text block (chapter summary, named entities, recurring terms, ...).
 * An absent artefact renders `''`: the slot is skipped silently, so a zero-artefact project
 * translates without noise. `MT_TRANSLATE_SLOTS_STRICT=1` still turns the absent artefact
 * into a throw (inside the loaders).
 */

export interface TranslateContextSlotSpec {
  /** One of the existing {@link TranslateSlot} names. */
  name: TranslateSlot
  /**
   * Renders the slot block; returns `''` when the artefact is absent. Reuses the loaders of
   * `slots.ts` (they keep their strict / silent contract).
   */
  loader: (args: { chaptersDir: string; chapter: number; ctx: ToolContext }) => Promise<string>
  /** Lower number = shrunk first when the prompt budget is tight. */
  priority: number
  /** Max tokens of the rendered block; over-budget tails are dropped before lower priorities. */
  maxTokens: number
}

/**
 * The five default slots, in {@link TRANSLATE_SLOTS} order. `glossary` is accounting only: the
 * prompt builder injects the parsed glossary itself (only the terms a unit uses), so its loaded
 * text never reaches the prompt — {@link promptContextSlots} drops the spec before the prompt
 * budget is resolved. Its loader keeps the `term = ru` rendering for callers that account for it.
 */
export const DEFAULT_CONTEXT_SLOTS: readonly TranslateContextSlotSpec[] = [
  {
    name: 'summary',
    loader: ({ chaptersDir, chapter }) => loadChapterSummary(chaptersDir, chapter),
    priority: 1,
    maxTokens: 512,
  },
  {
    name: 'glossary',
    loader: ({ chaptersDir }) => loadGlossaryAccounting(chaptersDir),
    priority: 2,
    maxTokens: 1024,
  },
  {
    name: 'ner',
    loader: ({ chaptersDir, chapter, ctx }) =>
      loadChapterEntities(chaptersDir, chapter, ctx, undefined, { silent: true }),
    priority: 3,
    maxTokens: 512,
  },
  {
    name: 'vocab',
    loader: ({ chaptersDir, chapter, ctx }) =>
      loadChapterVocabulary(chaptersDir, chapter, ctx, undefined, { silent: true }),
    priority: 4,
    maxTokens: 256,
  },
  {
    name: 'priorTerms',
    loader: ({ chaptersDir, chapter }) => loadPriorTerms(chaptersDir, chapter),
    priority: 5,
    maxTokens: 256,
  },
]

/**
 * Descriptors whose rendered text reaches the prompt. The `glossary` slot is accounting only:
 * the prompt builder injects the pinned terms a unit uses, so rendering the whole glossary into
 * the slot list would spend the prompt budget on a block that is never read.
 */
export function promptContextSlots(
  specs: readonly TranslateContextSlotSpec[],
): TranslateContextSlotSpec[] {
  return specs.filter((spec) => spec.name !== 'glossary')
}

/** Prior-terms block from `glossary-index.json`; `''` when the index is absent. */
async function loadPriorTerms(chaptersDir: string, chapter: number): Promise<string> {
  const index = readGlossaryIndex(join(chaptersDir, GLOSSARY_INDEX_FILE))
  return index === undefined ? '' : renderPriorTerms(index, chapter)
}

/**
 * Accounting rendering of the glossary slot: one `term = ru` line per pinned term, a bare
 * `term` line per untranslated one (mirrors the block the prompt builder injects). `''` when
 * `glossary.json` is absent; an unparsable file degrades to `''` here — the body translator's
 * own {@link loadGlossaryOrEmpty} still fails loudly on it.
 */
async function loadGlossaryAccounting(chaptersDir: string): Promise<string> {
  const raw = await readGlossaryOrEmptyText(chaptersDir)
  if (raw.trim() === '') return ''
  const glossary = parseGlossary(raw)
  if (glossary === undefined) return ''
  const lines = [GLOSSARY_BLOCK_HEADER]
  for (const term of glossary.terms) {
    lines.push(term.ru !== null && term.ru.trim() !== '' ? `${term.term} = ${term.ru}` : term.term)
  }
  return lines.join('\n')
}

/** One rendered slot block, ready for prompt composition or budget accounting. */
export interface ResolvedContextSlot {
  name: TranslateSlot
  /** Rendered block text; never empty. */
  text: string
  priority: number
  maxTokens: number
}

/** Drops trailing whitespace-separated words while the text exceeds `maxTokens`. */
export function capTextTokens(text: string, maxTokens: number): string {
  if (countTextTokens(text) <= maxTokens) return text
  const words = text.split(/(\s+)/)
  let out = text
  while (words.length > 0 && countTextTokens(out) > maxTokens) {
    // drop trailing word + its preceding separator
    words.pop()
    if (words.length > 0 && /^\s+$/.test(words[words.length - 1] ?? '')) words.pop()
    out = words.join('').trimEnd()
  }
  return out
}

/**
 * Shrinks slot blocks into `budgetTokens` (T184 token budget): blocks are shrunk in ascending
 * `priority` order (lower number first); a block already at its `maxTokens` cap is dropped.
 * When the budget cannot be determined (`undefined`), blocks are returned unchanged.
 */
export function shrinkContextSlots(
  blocks: readonly ResolvedContextSlot[],
  budgetTokens: number | undefined,
): ResolvedContextSlot[] {
  const out = blocks.map((block) => ({ ...block }))
  if (budgetTokens === undefined) return out
  const total = () => out.reduce((sum, block) => sum + countTextTokens(block.text), 0)
  if (total() <= budgetTokens) return out
  const order = [...out].sort((a, b) => a.priority - b.priority)
  for (const block of order) {
    if (total() <= budgetTokens) break
    // tails past the block's own cap are dropped first (lower priorities keep their blocks)
    const capped = capTextTokens(block.text, block.maxTokens)
    if (capped !== '' && countTextTokens(capped) < countTextTokens(block.text)) {
      block.text = capped
    }
    if (total() > budgetTokens) {
      const index = out.indexOf(block)
      if (index >= 0) out.splice(index, 1)
    }
  }
  return out.filter((block) => block.text.trim() !== '')
}

/**
 * Renders the selected slots of one chapter, caps every block at its own `maxTokens` and
 * shrinks the result into the token budget. Absent artefacts (`''` from the loader) are
 * skipped silently.
 */
export async function resolveContextSlots(args: {
  specs: readonly TranslateContextSlotSpec[]
  selected: ReadonlySet<TranslateSlot>
  chaptersDir: string
  chapter: number
  ctx: ToolContext
  budgetTokens?: number
}): Promise<ResolvedContextSlot[]> {
  const rendered: ResolvedContextSlot[] = []
  for (const spec of args.specs) {
    if (!args.selected.has(spec.name)) continue
    const text = capTextTokens((await spec.loader(args)).trim(), spec.maxTokens)
    if (text === '') continue
    rendered.push({ name: spec.name, text, priority: spec.priority, maxTokens: spec.maxTokens })
  }
  return shrinkContextSlots(rendered, args.budgetTokens)
}
