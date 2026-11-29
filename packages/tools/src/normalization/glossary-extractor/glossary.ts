import { readFile } from 'node:fs/promises'
import { chapterHeadingNumber } from '@mt/core'
import { GLOSSARY_MAX_REFS_PER_TERM } from '@mt/core'
import { type LlmGlossaryEntry, mapCategory } from '../glossary-llm.js'
import { compileTermMatcher, countTerms } from '../term-tagger.js'
import type { Glossary, GlossaryChapter, GlossaryTerm, GlossaryTermType } from '../term-tagger.js'
import type { ReportedTerm } from '../translation-prompt.js'
import {
  type GlossaryExtractOptions,
  extractCandidates,
  guessType,
  seedCandidates,
  slugify,
} from './candidates.js'

/** Unique id from a slug base: `base`, `base-2`, `base-3`, … (`taken` is updated). */
export function uniqueId(base: string, taken: Set<string>): string {
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  taken.add(id)
  return id
}

/** Recomputes `count` / `firstChapter` of every term from the corpus (pure). */
export function recountGlossary(glossary: Glossary, chapters: GlossaryChapter[]): Glossary {
  const matcher = compileTermMatcher(glossary)
  const totals = new Map<string, number>()
  const first = new Map<string, number>()
  for (const { chapter, text } of [...chapters].sort((a, b) => a.chapter - b.chapter)) {
    for (const [id, n] of countTerms(text, glossary, matcher)) {
      totals.set(id, (totals.get(id) ?? 0) + n)
      if (!first.has(id)) first.set(id, chapter)
    }
  }
  return {
    ...glossary,
    terms: glossary.terms.map((t) => ({
      ...t,
      count: totals.get(t.id) ?? 0,
      firstChapter: first.get(t.id) ?? t.firstChapter ?? null,
    })),
  }
}

/**
 * Builds (or updates) the glossary for a corpus.
 *
 * - Existing entries are kept as-is (order, `id`, `type`, `ru`, `aliases`, manual edits and
 *   human-added terms); only `count` / `firstChapter` are recomputed from the corpus.
 * - New candidates are appended (count desc), ids are unique.
 * - Terms listed in `existing.ignored` are never re-added.
 */
export function buildGlossary(
  chapters: GlossaryChapter[],
  existing?: Glossary,
  options: GlossaryExtractOptions = {},
): Glossary {
  const ignored = [...new Set([...(existing?.ignored ?? []), ...(options.ignored ?? [])])]
  const known = new Set<string>()
  const taken = new Set<string>()
  const terms: GlossaryTerm[] = []
  for (const t of existing?.terms ?? []) {
    terms.push({ ...t, aliases: [...(t.aliases ?? [])], ru: t.ru ?? null })
    taken.add(t.id)
    known.add(t.term.trim().toLowerCase())
    for (const a of t.aliases ?? []) known.add(a.trim().toLowerCase())
  }
  const scanned =
    options.candidates ?? extractCandidates(chapters, { minCount: options.minCount, ignored })
  const fresh = seedCandidates(scanned, options.ner)
    .filter((c) => !known.has(c.term.trim().toLowerCase()))
    .filter((c) => !ignored.includes(c.term))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term))
  for (const c of fresh) {
    terms.push({
      id: uniqueId(slugify(c.term), taken),
      term: c.term,
      type: c.type,
      count: c.count,
      firstChapter: c.firstChapter,
      ru: null,
      aliases: [],
    })
  }

  // Recount every entry with the tagger's own matching rules (existing + new, consistent).
  return recountGlossary(
    {
      terms,
      ignored,
      ...(existing?.rejected && existing.rejected.length > 0
        ? { rejected: existing.rejected }
        : {}),
    },
    chapters,
  )
}

/**
 * Merges the entries reported by the model into a glossary (pure).
 *
 * - A term that is already in the glossary keeps its `ru`; its `type` is only refined when
 *   the term is new in this run (`protectedIds` holds the ids of the reused terms). A locked
 *   term is never refined (`type`/`ru` stay exactly as the human fixed them).
 * - An unknown term is appended (reported type/description applied, id via `slugify`).
 * - `references` of an entry point to the terms that exist in the glossary.
 */
export function mergeExtractedEntries(
  glossary: Glossary,
  entries: LlmGlossaryEntry[],
  protectedIds: Set<string> = new Set(),
): Glossary {
  const taken = new Set<string>()
  const bySurface = new Map<string, GlossaryTerm>()
  const terms: GlossaryTerm[] = []
  for (const t of glossary.terms) {
    const copy: GlossaryTerm = { ...t, aliases: [...(t.aliases ?? [])] }
    terms.push(copy)
    taken.add(copy.id)
    bySurface.set(copy.term.trim().toLowerCase(), copy)
    for (const a of copy.aliases) bySurface.set(a.trim().toLowerCase(), copy)
  }
  const ignored = new Set((glossary.ignored ?? []).map((s) => s.toLowerCase()))
  for (const entry of entries) {
    const key = entry.name.trim().toLowerCase()
    if (key === '' || ignored.has(key)) continue
    const match = bySurface.get(key)
    if (match) {
      if (entry.description !== '' && !match.description) match.description = entry.description
      if (!match.locked && !protectedIds.has(match.id) && entry.category !== '') {
        match.type = mapCategory(entry.category)
      }
      const merged = [...new Set([...(match.references ?? []), ...entry.references])]
      if (merged.length > 0) match.references = merged
      continue
    }
    const term: GlossaryTerm = {
      id: uniqueId(slugify(entry.name), taken),
      term: entry.name,
      type: mapCategory(entry.category),
      count: 0,
      firstChapter: null,
      ru: null,
      aliases: [],
      ...(entry.description !== '' ? { description: entry.description } : {}),
      ...(entry.references.length > 0 ? { references: [...entry.references] } : {}),
    }
    terms.push(term)
    bySurface.set(key, term)
  }
  return { ...glossary, terms }
}

/** Relations between the glossary terms: term name -> related term names. */
export type GlossaryRelations = Map<string, string[]>

/**
 * Heuristic relations: two terms that appear in the same sentence of the corpus are
 * related. The most frequent neighbours win when a term has too many of them.
 */
export function coOccurrenceRelations(
  chapters: GlossaryChapter[],
  glossary: Glossary,
  maxPerTerm = GLOSSARY_MAX_REFS_PER_TERM,
): GlossaryRelations {
  const matcher = compileTermMatcher(glossary)
  const byId = new Map(glossary.terms.map((t) => [t.id, t.term]))
  const counts = new Map<string, Map<string, number>>()
  for (const { text } of chapters) {
    for (const segment of text.split('\n').flatMap((line) => line.split(/[.!?]+\s+/))) {
      const found = new Set<string>()
      for (const [id] of countTerms(segment, glossary, matcher)) found.add(id)
      if (found.size < 2) continue
      const names = [...found].map((id) => byId.get(id)).filter((n): n is string => !!n)
      for (const a of names) {
        const neighbours = counts.get(a) ?? new Map<string, number>()
        for (const b of names) {
          if (a === b) continue
          neighbours.set(b, (neighbours.get(b) ?? 0) + 1)
        }
        counts.set(a, neighbours)
      }
    }
  }
  const relations: GlossaryRelations = new Map()
  for (const [name, neighbours] of counts) {
    const top = [...neighbours.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, maxPerTerm)
      .map(([other]) => other)
    relations.set(name, top)
  }
  return relations
}

/**
 * Adds the relations to the glossary terms (pure): `references` holds the names of the
 * related terms that exist in the glossary (sorted, unique).
 */
export function applyRelations(glossary: Glossary, relations: GlossaryRelations): Glossary {
  const byName = new Map<string, string>()
  for (const t of glossary.terms) byName.set(t.term.trim().toLowerCase(), t.id)
  const terms = glossary.terms.map((term) => {
    const extra = relations.get(term.term) ?? []
    const merged = new Set([...(term.references ?? []), ...extra])
    const kept = [...merged]
      .map((name) => name.trim())
      .filter((name) => name !== '' && byName.has(name.toLowerCase()))
      .filter((name) => name.toLowerCase() !== term.term.trim().toLowerCase())
      .sort((a, b) => a.localeCompare(b))
    const { references: _previous, ...rest } = term
    return kept.length > 0 ? { ...rest, references: kept } : rest
  })
  return { ...glossary, terms }
}

// constants-allow: typed with a module-local type
const TYPE_ORDER: GlossaryTermType[] = ['character', 'place', 'item', 'skill', 'term']

/** Sorts the terms by category then name (like the machinum-llm `joinNames`). */
export function sortGlossary(glossary: Glossary): Glossary {
  const rank = (type: GlossaryTermType): number => {
    const index = TYPE_ORDER.indexOf(type)
    return index === -1 ? TYPE_ORDER.length : index
  }
  return {
    ...glossary,
    terms: [...glossary.terms].sort(
      (a, b) => rank(a.type) - rank(b.type) || a.term.localeCompare(b.term),
    ),
  }
}

/**
 * Conservative auto-merge of model-reported terms (see {@link parseReportedTerms}) into a glossary.
 * Pure: returns a new glossary, the input is never mutated.
 *
 * - A reported surface form matching an existing term or alias (case-insensitive) NEVER changes
 *   `ru` — a differing value is queued in `pending` (skipped when equal, already pending, in
 *   `rejected`, or the term is locked: a locked term is never re-proposed, its `ru` is final).
 * - Unknown terms are appended as new entries (reported `type`/`ru` applied, id via `slugify`)
 *   unless listed in `ignored`; a `ru` value in `rejected` is stored as `null` instead.
 */
export function mergeReportedTerms(existing: Glossary, reported: ReportedTerm[]): Glossary {
  const rejected = new Set(existing.rejected ?? [])
  const ignored = new Set((existing.ignored ?? []).map((s) => s.toLowerCase()))
  const taken = new Set<string>()
  const bySurface = new Map<string, GlossaryTerm>()
  const terms: GlossaryTerm[] = []
  for (const t of existing.terms) {
    const copy: GlossaryTerm = { ...t, aliases: [...(t.aliases ?? [])] }
    terms.push(copy)
    taken.add(copy.id)
    bySurface.set(copy.term.trim().toLowerCase(), copy)
    for (const a of copy.aliases) bySurface.set(a.trim().toLowerCase(), copy)
  }
  for (const r of reported) {
    const match = bySurface.get(r.term.toLowerCase())
    if (match) {
      if (match.locked) continue
      if (r.ru === null || r.ru === (match.ru ?? null) || rejected.has(r.ru)) continue
      const pending = match.pending ?? []
      if (!pending.includes(r.ru)) match.pending = [...pending, r.ru]
      continue
    }
    if (ignored.has(r.term.toLowerCase())) continue
    const term: GlossaryTerm = {
      id: uniqueId(slugify(r.term), taken),
      term: r.term,
      type: r.type ?? guessType(r.term),
      count: 0,
      firstChapter: null,
      ru: r.ru !== null && !rejected.has(r.ru) ? r.ru : null,
      aliases: [],
    }
    terms.push(term)
    bySurface.set(r.term.toLowerCase(), term)
  }
  return {
    terms,
    ignored: existing.ignored ?? [],
    ...(existing.rejected ? { rejected: existing.rejected } : {}),
  }
}

/** Parses a `glossary.json` text; `undefined` for empty or malformed input. */
export function parseGlossary(json: string): Glossary | undefined {
  try {
    const raw = JSON.parse(json) as Partial<Glossary>
    if (!raw || !Array.isArray(raw.terms)) return undefined
    return {
      terms: raw.terms,
      ...(raw.ignored ? { ignored: raw.ignored } : {}),
      ...(raw.rejected && raw.rejected.length > 0 ? { rejected: raw.rejected } : {}),
    }
  } catch {
    return undefined
  }
}

/** Reads and parses a `glossary.json` file; `undefined` when absent or malformed. */
export async function readGlossaryFile(path: string): Promise<Glossary | undefined> {
  try {
    return parseGlossary(await readFile(path, 'utf-8'))
  } catch {
    return undefined
  }
}

/** Stable pretty JSON for `glossary.json` (human-editable). */
export function serializeGlossary(glossary: Glossary): string {
  return `${JSON.stringify(
    { terms: glossary.terms, ignored: glossary.ignored ?? [], rejected: glossary.rejected ?? [] },
    null,
    2,
  )}\n`
}

/** Chapter number from a `# Chapter N` / `# Глава N` heading, else the fallback. */
export function chapterNumberOf(md: string, fallback: number): number {
  return chapterHeadingNumber(md) ?? fallback
}
