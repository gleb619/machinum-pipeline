/** Pure scoring functions for translation output. All scores are 0..1 unless noted. */

export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
}

/** 1 when EN and RU have the same number of non-empty lines, else min/max ratio. */
export function paragraphParity(en: string, ru: string): number {
  const a = splitLines(en).length
  const b = splitLines(ru).length
  if (a === 0 && b === 0) return 1
  if (a === 0 || b === 0) return 0
  return Math.min(a, b) / Math.max(a, b)
}

/** True when line counts are exactly equal. */
export function paragraphParityExact(en: string, ru: string): boolean {
  return splitLines(en).length === splitLines(ru).length
}

const WORD = /\p{L}+/gu

/**
 * Russian case/plural endings used for stem-aware glossary matching. Longest first so
 * `сумкой` strips `ой` rather than only `й`. A stem shorter than three letters is kept
 * whole, which avoids collapsing short unrelated words (`он` / `она`).
 */
const RU_ENDINGS = (
  'ами ями ыми ими ого его ому ему ая яя ое ее ые ие ый ий ой ей ом ем ' +
  'ам ям ах ях ую юю ых их ым им а я у ю е и ы о ь й'
).split(' ')

/** Latin fallback for romanised fixtures (`sumka` / `sumki`). */
const LATIN_ENDINGS = ['ies', 'es', 's', 'a', 'i', 'u', 'y', 'e', 'o']

function stem(word: string): string {
  const lower = word.toLowerCase()
  const endings = /[а-яё]/i.test(lower) ? RU_ENDINGS : LATIN_ENDINGS
  for (const ending of endings) {
    const keep = lower.length - ending.length
    if (lower.endsWith(ending) && keep >= 3) return lower.slice(0, keep)
  }
  return lower
}

function words(text: string): string[] {
  return text.match(WORD)?.map((word) => word.toLowerCase()) ?? []
}

/** Exact form or a shared stem (`сумка` / `сумки`, `бледный хор` / `бледного хора`). */
function sameForm(a: string, b: string): boolean {
  if (a === b) return true
  return stem(a) === stem(b)
}

/** True when a contiguous occurrence of the phrase appears in any inflected form. */
function hasPhraseForm(text: string, phrase: string): boolean {
  const wanted = words(phrase)
  if (wanted.length === 0) return false
  const tokens = words(text)
  for (let start = 0; start <= tokens.length - wanted.length; start++) {
    let matched = true
    for (let offset = 0; offset < wanted.length; offset++) {
      if (!sameForm(tokens[start + offset] ?? '', wanted[offset] ?? '')) {
        matched = false
        break
      }
    }
    if (matched) return true
  }
  return false
}

/**
 * Share of glossary terms (present in `en`) whose RU form or an inflected form of it
 * appears in `ru` (case-insensitive, stem-aware).
 */
export function glossaryHits(ru: string, glossary: Record<string, string>, en?: string): number {
  const lowEn = en?.toLowerCase()
  const terms = Object.entries(glossary).filter(([term]) =>
    lowEn === undefined ? true : lowEn.includes(term.toLowerCase()),
  )
  if (terms.length === 0) return 1
  const hit = terms.filter(([, tr]) => hasPhraseForm(ru, tr)).length
  return hit / terms.length
}

/** Cyrillic letters / all letters. 0 when no letters. */
export function cyrillicRatio(text: string): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (letters === 0) return 0
  const cyr = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0
  return cyr / letters
}

/** True when output is blank or (near-)identical to the source. */
export function emptyOrEcho(en: string, ru: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
  const r = norm(ru)
  return r === '' || r === norm(en)
}

export interface ScoreInput {
  en: string
  ru: string
  glossary: Record<string, string>
}

export interface ScoreResult {
  parity: number
  glossary: number
  cyrillic: number
  failed: boolean
  score: number
}

const WEIGHTS = { parity: 0.3, glossary: 0.3, cyrillic: 0.4 }

/** Aggregate: weighted parity/glossary/cyrillic; 0 for empty or echoed output. */
export function scoreTranslation({ en, ru, glossary }: ScoreInput): ScoreResult {
  const failed = emptyOrEcho(en, ru)
  const parity = paragraphParity(en, ru)
  const gl = glossaryHits(ru, glossary, en)
  const cyr = Math.min(1, cyrillicRatio(ru))
  const score = failed
    ? 0
    : WEIGHTS.parity * parity + WEIGHTS.glossary * gl + WEIGHTS.cyrillic * cyr
  return { parity, glossary: gl, cyrillic: cyr, failed, score }
}
