import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ToolContext } from '@mt/core'
import { parseGlossary } from '../glossary-extractor.js'
import type { Glossary } from '../term-tagger.js'
import { countTextTokens } from '../token-counter.js'

/**
 * `chaptersDir/glossary.json`, or an empty glossary only when the file does not exist. A file
 * that exists but cannot be read or parsed throws: silently translating a whole book without
 * its pinned terms is worse than failing.
 */
export async function loadGlossaryOrEmpty(chaptersDir: string): Promise<Glossary> {
  const path = join(chaptersDir, 'glossary.json')
  let text: string
  try {
    text = await readFile(path, 'utf-8')
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return { terms: [] }
    throw new Error(
      `failed to read glossary ${path}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    )
  }
  const glossary = parseGlossary(text)
  if (!glossary) throw new Error(`failed to parse glossary ${path}: expected {"terms": [...]}`)
  return glossary
}

/** Summary text of a chapter (`## Summary` section of `chaptersDir/schema/chapter<N>.summary.md`). */
export async function loadChapterSummary(chaptersDir: string, n: number): Promise<string> {
  try {
    const md = await readFile(join(chaptersDir, 'schema', `chapter${n}.summary.md`), 'utf-8')
    return md.split(/^##\s+Summary\s*$/m)[1]?.trim() ?? ''
  } catch {
    return ''
  }
}

/** Prompt-context slots the chapter body translator can inject. */
export type TranslateSlot = 'summary' | 'glossary' | 'ner' | 'vocab' | 'priorTerms'

/** Every slot name, in declaration order. The prompt order is the block order in `translate.system`. */
export const TRANSLATE_SLOTS: readonly TranslateSlot[] = [
  'summary',
  'glossary',
  'ner',
  'vocab',
  'priorTerms',
]

/**
 * Parsed `MT_TRANSLATE_SLOTS` (comma list, e.g. `summary,ner`); empty/absent = all slots.
 * An unknown name throws: a typo must not silently drop a slot from every prompt.
 */
export function translateSlots(
  env: Record<string, string | undefined> = process.env,
): TranslateSlot[] {
  const raw = (env.MT_TRANSLATE_SLOTS ?? '').trim()
  if (raw === '') return [...TRANSLATE_SLOTS]
  const out: TranslateSlot[] = []
  for (const part of raw.split(',')) {
    const name = part.trim()
    if (name === '') continue
    const slot = TRANSLATE_SLOTS.find((s) => s === name)
    if (slot === undefined) {
      throw new Error(
        `unknown MT_TRANSLATE_SLOTS value '${name}': expected ${TRANSLATE_SLOTS.join('|')}`,
      )
    }
    if (!out.includes(slot)) out.push(slot)
  }
  return out
}

/** `MT_TRANSLATE_SLOTS_STRICT=1`: a missing slot artefact is an error instead of a warning. */
export function translateSlotsStrict(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.MT_TRANSLATE_SLOTS_STRICT === '1'
}

/** Hard cap of the rendered entity block (roadmap step 8). */
export const ENTITY_BLOCK_CAP = 1500
/** Hard cap of the rendered recurring-term block. */
export const VOCAB_BLOCK_CAP = 800
/** Book-wide fallback size for vocabulary terms that carry no `chapters[]`. */
export const VOCAB_BOOK_TOP = 20

export const ENTITY_BLOCK_HEADER =
  'Named entities in this chapter (keep spelling and gender consistent):'
export const VOCAB_BLOCK_HEADER = 'Recurring terms (translate the same way every time):'

/** Minimal entity shape the block renderer needs (the stage artefact carries more). */
export interface SlotEntity {
  name: string
  kind: string
  aliases?: string[]
}

/** Minimal vocabulary-term shape the block renderer needs. */
export interface SlotVocabTerm {
  term: string
  kind: string
  count: number
  chapters?: number[]
}

/** Options of the slot artefact loaders: `silent` suppresses the absent-arteffact warn. */
export interface SlotLoadOptions {
  /** Absent artefact = `''` without a warn (context-slot resolution skips silently). */
  silent?: boolean
}

/** Renders entities in artefact order (rank), dropping whole lines past `cap` characters. */
export function renderEntityBlock(
  entities: readonly SlotEntity[],
  cap: number = ENTITY_BLOCK_CAP,
  capTokens?: number,
): string {
  const lines = [ENTITY_BLOCK_HEADER]
  let size = ENTITY_BLOCK_HEADER.length
  for (const entity of entities) {
    const aliases = (entity.aliases ?? []).map((a) => a.trim()).filter((a) => a !== '')
    const meta = aliases.length > 0 ? `${entity.kind}; aliases: ${aliases.join(', ')}` : entity.kind
    const line = `- ${entity.name} (${meta})`
    if (size + 1 + line.length > cap) break
    const next = [...lines, line].join('\n')
    if (capTokens !== undefined && countTextTokens(next) > capTokens) break
    lines.push(line)
    size += 1 + line.length
  }
  return lines.join('\n')
}

/**
 * Renders the recurring terms of chapter `chapter` in artefact order, dropping whole lines past
 * `cap`. A term without `chapters[]` is book-wide: it participates through the book top-N.
 */
export function renderVocabBlock(
  terms: readonly SlotVocabTerm[],
  chapter: number,
  cap: number = VOCAB_BLOCK_CAP,
  capTokens?: number,
): string {
  const bookTop = new Set(
    terms
      .filter((t) => t.chapters === undefined || t.chapters.length === 0)
      .slice()
      .sort((a, b) => b.count - a.count)
      .slice(0, VOCAB_BOOK_TOP)
      .map((t) => t.term),
  )
  const lines = [VOCAB_BLOCK_HEADER]
  let size = VOCAB_BLOCK_HEADER.length
  for (const term of terms) {
    if (!(term.chapters?.includes(chapter) || bookTop.has(term.term))) continue
    const line = `${term.term} (${term.kind}, ×${term.count})`
    if (size + 1 + line.length > cap) break
    const next = [...lines, line].join('\n')
    if (capTokens !== undefined && countTextTokens(next) > capTokens) break
    lines.push(line)
    size += 1 + line.length
  }
  return lines.join('\n')
}

/**
 * Raw text of `chaptersDir/glossary.json` for budget accounting of the `glossary` context slot;
 * `''` when the file is absent (the parsed {@link Glossary} object is injected by the prompt
 * builder itself, so only the accounting text lives here).
 */
export async function readGlossaryOrEmptyText(chaptersDir: string): Promise<string> {
  try {
    return await readFile(join(chaptersDir, 'glossary.json'), 'utf-8')
  } catch {
    return ''
  }
}

/** Reads a slot artefact: absent = `''` + one warn (strict: throw); unreadable/unparsable: throw. */
async function readSlotFile(
  path: string,
  slot: TranslateSlot,
  chapter: number,
  ctx: ToolContext,
  env: Record<string, string | undefined>,
  options: SlotLoadOptions = {},
): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf-8')
  } catch (err) {
    if ((err as { code?: string }).code !== 'ENOENT') {
      throw new Error(
        `failed to read ${slot} slot ${path}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      )
    }
    const message = `[translate] chapter ${chapter}: missing ${slot} slot file ${path}, injecting an empty block`
    if (translateSlotsStrict(env)) throw new Error(message)
    if (!options.silent) ctx.run.logger.warn(message)
    return undefined
  }
}

function parseSlotJson(text: string, path: string, slot: TranslateSlot): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error(
      `failed to parse ${slot} slot ${path}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    )
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((v): v is string => typeof v === 'string')
}

function numberList(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((v): v is number => typeof v === 'number')
}

/**
 * Named-entity block of a chapter (`chaptersDir/schema/chapter<N>.entities.json`). The file is
 * absent before the NER stage: the block degrades to `''` with one warning (strict: throw).
 */
export async function loadChapterEntities(
  chaptersDir: string,
  n: number,
  ctx: ToolContext,
  env: Record<string, string | undefined> = process.env,
  options: SlotLoadOptions = {},
): Promise<string> {
  const path = join(chaptersDir, 'schema', `chapter${n}.entities.json`)
  const text = await readSlotFile(path, 'ner', n, ctx, env, options)
  if (text === undefined) return ''
  const raw = asRecord(parseSlotJson(text, path, 'ner'))?.entities
  if (!Array.isArray(raw)) {
    throw new Error(`failed to parse ner slot ${path}: expected {"entities": [...]}`)
  }
  const entities: SlotEntity[] = []
  for (const item of raw) {
    const rec = asRecord(item)
    const name = typeof rec?.name === 'string' ? rec.name.trim() : ''
    if (name === '') continue
    entities.push({
      name,
      kind: typeof rec?.kind === 'string' ? rec.kind : 'entity',
      aliases: stringList(rec?.aliases),
    })
  }
  return renderEntityBlock(entities)
}

/**
 * Recurring-term block of a chapter (`chaptersDir/schema/vocabulary.json`), restricted to the
 * terms whose `chapters[]` contains `n`. Absent file = `''` + one warning (strict: throw).
 */
export async function loadChapterVocabulary(
  chaptersDir: string,
  n: number,
  ctx: ToolContext,
  env: Record<string, string | undefined> = process.env,
  options: SlotLoadOptions = {},
): Promise<string> {
  const path = join(chaptersDir, 'schema', 'vocabulary.json')
  const text = await readSlotFile(path, 'vocab', n, ctx, env, options)
  if (text === undefined) return ''
  const raw = asRecord(parseSlotJson(text, path, 'vocab'))?.terms
  if (!Array.isArray(raw)) {
    throw new Error(`failed to parse vocab slot ${path}: expected {"terms": [...]}`)
  }
  const terms: SlotVocabTerm[] = []
  for (const item of raw) {
    const rec = asRecord(item)
    const term = typeof rec?.term === 'string' ? rec.term.trim() : ''
    if (term === '') continue
    terms.push({
      term,
      kind: typeof rec?.kind === 'string' ? rec.kind : 'term',
      count: typeof rec?.count === 'number' ? rec.count : 0,
      chapters: numberList(rec?.chapters),
    })
  }
  return renderVocabBlock(terms, n)
}
