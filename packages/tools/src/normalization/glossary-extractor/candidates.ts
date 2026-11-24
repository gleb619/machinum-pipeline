import { BRACKET_TERM_MAX_WORDS, GLOSSARY_ALWAYS_CAP_MIN_COUNT, GLOSSARY_MIN_COUNT } from '@mt/core'
import {
  CONCEPT_WORDS,
  ITEM_WORDS,
  PLACE_WORDS,
  SKILL_WORDS,
  isCommonWord,
} from '../glossary-lexicon.js'
import type { NerCandidate } from '../ner-candidates.js'
import type { GlossaryChapter, GlossaryTermType } from '../term-tagger.js'
import { mapProse } from '../term-tagger.js'

/** One candidate term found in the corpus. */
export interface GlossaryCandidate {
  term: string
  count: number
  firstChapter: number
  type: GlossaryTermType
}

export interface GlossaryExtractOptions {
  /** Min corpus-wide occurrences for a plain (non-bracketed) candidate. Default: 2. */
  minCount?: number
  /** Terms to never propose (merged with `existing.ignored`). */
  ignored?: string[]
  /** Pre-computed candidates (skips the heuristic scan). */
  candidates?: GlossaryCandidate[]
  /** NER candidates seeding the pool (their kind refines a guessed type). */
  ner?: NerCandidate[]
}

/** Best-effort type guess from the term's last word (and the first word for `Mount X`). */
export function guessType(term: string): GlossaryTermType {
  const bracketed = term.startsWith('[')
  const words = term.replace(/^\[|\]$/g, '').split(/\s+/)
  const last = words[words.length - 1] ?? ''
  const first = words[0] ?? ''
  if (PLACE_WORDS.test(last) || first === 'Mount') return 'place'
  if (ITEM_WORDS.test(last)) return 'item'
  if (SKILL_WORDS.test(last)) return 'skill'
  if (CONCEPT_WORDS.test(last)) return 'term'
  return bracketed ? 'term' : 'character'
}

/** Lowercase, hyphenated, ASCII-ish slug of a term. */
export function slugify(term: string): string {
  const s = term
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return s === '' ? 'term' : s
}

const BRACKET = /\[([^[\]\n]{2,60})\]/g
const MULTI =
  /\b[A-Z][a-z]+(?:[-'][A-Z][a-z]+)*(?:\s+(?:(?:of(?:\s+the)?|de|von|van|la|le)\s+)?[A-Z][a-z]+(?:[-'][A-Z][a-z]+)*){1,3}/g
const SINGLE = /\b[A-Z][a-z]{2,}\b/g

function isSentenceStart(line: string, index: number): boolean {
  const before = line.slice(0, index).replace(/["'(\[*_\s]+$/u, '')
  return before === '' || /[.!?:]$/.test(before)
}

function bump(
  map: Map<string, GlossaryCandidate>,
  term: string,
  chapter: number,
  type?: GlossaryTermType,
) {
  const c = map.get(term)
  if (c) {
    c.count++
    c.firstChapter = Math.min(c.firstChapter, chapter)
  } else {
    map.set(term, { term, count: 1, firstChapter: chapter, type: type ?? guessType(term) })
  }
}

/** Short `[Name]` labels; system sentences (`[System: ...]`, `[You gained...!]`) are not terms. */
function bracketTerm(inner: string): string | null {
  const t = inner.trim()
  if (
    /[:!?.,;]/.test(t) ||
    t.split(/\s+/).length > BRACKET_TERM_MAX_WORDS ||
    !/^[A-Za-z]/.test(t)
  ) {
    return null
  }
  return `[${t}]`
}

/** Extracts glossary candidates from a corpus (heuristic, no LLM). Counts are corpus-wide. */
export function extractCandidates(
  chapters: GlossaryChapter[],
  options: GlossaryExtractOptions = {},
): GlossaryCandidate[] {
  const minCount = options.minCount ?? GLOSSARY_MIN_COUNT
  const ignored = new Set(options.ignored ?? [])
  const multi = new Map<string, GlossaryCandidate>()
  const bracketed = new Map<string, GlossaryCandidate>()
  const mid = new Map<string, GlossaryCandidate>()
  const capAll = new Map<string, GlossaryCandidate>()
  const lower = new Map<string, number>()

  for (const { chapter, text } of chapters) {
    mapProse(text, (seg) => {
      for (const word of seg.match(/\b[a-z]{3,}\b/g) ?? [])
        lower.set(word, (lower.get(word) ?? 0) + 1)
      const masked: Array<[number, number]> = []
      for (const m of seg.matchAll(BRACKET)) {
        const term = bracketTerm(m[1] ?? '')
        const at = m.index ?? 0
        masked.push([at, at + m[0].length])
        if (term) bump(bracketed, term, chapter)
      }
      for (const m of seg.matchAll(MULTI)) {
        const at = m.index ?? 0
        if (masked.some(([a, b]) => at < b && at + m[0].length > a)) continue
        // trim leading/trailing common words ("The Black Forest" -> "Black Forest")
        const words = m[0].split(/(\s+)/)
        let lo = 0
        let hi = words.length - 1
        while (
          lo <= hi &&
          (isCommonWord(words[lo] ?? '') || /^[A-Z][a-z]+ing$/.test(words[lo] ?? ''))
        )
          lo += 2
        while (hi >= lo && isCommonWord(words[hi] ?? '')) hi -= 2
        if (hi - lo < 2) continue
        const term = words.slice(lo, hi + 1).join('')
        const start = at + words.slice(0, lo).join('').length
        masked.push([start, start + term.length])
        bump(multi, term, chapter)
      }
      for (const m of seg.matchAll(SINGLE)) {
        const at = m.index ?? 0
        const w = m[0]
        if (isCommonWord(w)) continue
        if (masked.some(([a, b]) => at >= a && at < b)) continue
        bump(capAll, w, chapter)
        if (!isSentenceStart(seg, at)) bump(mid, w, chapter)
      }
      return seg
    })
  }

  const out: GlossaryCandidate[] = []
  for (const c of bracketed.values()) out.push(c)
  for (const c of multi.values()) if (c.count >= minCount) out.push(c)
  for (const c of capAll.values()) {
    const midCount = mid.get(c.term)?.count ?? 0
    const low = lower.get(c.term.toLowerCase()) ?? 0
    const repeatedMid = midCount >= 2 && midCount >= low
    const alwaysCap = c.count >= Math.max(GLOSSARY_ALWAYS_CAP_MIN_COUNT, minCount) && low === 0
    if (repeatedMid || alwaysCap) out.push(c)
  }
  return out.filter((c) => !ignored.has(c.term))
}

/** Glossary type of a NER entity kind. */
function typeOfKind(kind: NerCandidate['kind']): GlossaryTermType {
  switch (kind) {
    case 'person':
      return 'character'
    case 'place':
      return 'place'
    case 'organization':
      return 'term'
    default:
      return 'term'
  }
}

/**
 * Merges the NER candidates into the heuristic pool: a NER entity that the extractor
 * missed becomes a new candidate, and its kind refines a guessed `character` type
 * (a place read as a character becomes a place).
 */
export function seedCandidates(
  candidates: GlossaryCandidate[],
  ner: NerCandidate[] = [],
): GlossaryCandidate[] {
  const byKey = new Map<string, GlossaryCandidate>()
  for (const c of candidates) byKey.set(c.term.toLowerCase(), { ...c })
  for (const n of ner) {
    const key = n.text.toLowerCase()
    const current = byKey.get(key)
    if (!current) {
      byKey.set(key, {
        term: n.text,
        count: n.count ?? 1,
        firstChapter: n.firstChapter ?? 0,
        type: typeOfKind(n.kind),
      })
      continue
    }
    current.count = Math.max(current.count, n.count ?? 1)
    current.firstChapter = Math.min(current.firstChapter, n.firstChapter ?? current.firstChapter)
    if (current.type === 'character') {
      const refined = typeOfKind(n.kind)
      if (refined !== 'term' || n.kind === 'organization') current.type = refined
    }
  }
  return [...byKey.values()]
}
