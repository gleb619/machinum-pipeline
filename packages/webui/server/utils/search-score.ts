import type { SearchIndex, SearchIndexDocument } from './search-index.js'

/**
 * Pure offline query scorer for the search index (T423).
 *
 * Plain tf·idf with title boost, prefix expansion, a trigram/Levenshtein fuzzy fallback and
 * position-window snippets. No I/O: the route loads the index, this module ranks. The query
 * budget degrades to exact+prefix when the fuzzy phase would overshoot it.
 */

export interface SearchHighlight {
  start: number
  end: number
}

export interface SearchSnippet {
  text: string
  highlights: SearchHighlight[]
}

export interface SearchResult {
  id: string
  title: string
  snippet: SearchSnippet
  score: number
  source: SearchIndexDocument['source']
  mtime: number
  truncated?: boolean
}

export interface SearchQueryOptions {
  limit?: number
  offset?: number
  /** Soft ceiling for the fuzzy phase (milliseconds). Default 20. */
  budgetMs?: number
}

export interface SearchQueryResult {
  results: SearchResult[]
  /** True when the fuzzy phase was skipped or the budget was exceeded. */
  degraded: boolean
  tookMs: number
  docCount: number
}

const MAX_LIMIT = 200
const MAX_PREFIX_EXPANSIONS = 32
const MAX_FUZZY_CANDIDATES = 64
const MAX_FUZZY_MATCHES = 8
const MAX_TERM_LENGTH = 24
const SNIPPET_WINDOW = 160
const SNIPPET_LEAD = 60

/** Same word shape as the indexer; duplicated because the backend cannot import @mt/tools. */
const QUERY_WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu

/** Query-side stopwords (the index never stores them). Kept compact on purpose. */
const QUERY_STOPWORDS = new Set(
  (
    'a an and are as at be been but by can could did do does for from had has have he her his how i if in ' +
    'into is it its just me more most my no not now of on or our out she should so some than that the ' +
    'their them then there these they this to up us very was we were what when where which who why will ' +
    'with would you your ' +
    'а без бы был была были было быть в вас во вот все вы где да для до его ее если есть еще же за из или ' +
    'им их к как когда кто ли между меня мне много может можно мы на над надо нас не нет ни но ну о об он ' +
    'она они от по под при с сам свое себя со так там тебя тем то того тоже только тот тут ты у уже хотя ' +
    'чего чем через что чтобы эти этого этой этом этот я'
  ).split(' '),
)

/** Lowercased query tokens with stopwords removed. */
export function tokenizeQuery(text: string): string[] {
  return (text.toLowerCase().match(QUERY_WORD) ?? []).filter((token) => !QUERY_STOPWORDS.has(token))
}

const trigramsOf = (term: string): string[] => {
  const out: string[] = []
  for (let index = 0; index + 3 <= term.length; index++) out.push(term.slice(index, index + 3))
  return out
}

/** Bounded Damerau-Levenshtein distance; `Infinity` once it exceeds `max`. */
export function damerauLevenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return Number.POSITIVE_INFINITY
  const rows = a.length + 1
  const cols = b.length + 1
  const grid: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0))
  for (let i = 0; i < rows; i++) (grid[i] as number[])[0] = i
  for (let j = 0; j < cols; j++) (grid[0] as number[])[j] = j
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      const row = grid[i] as number[]
      const previous = grid[i - 1] as number[]
      let value = Math.min(
        (previous[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (previous[j - 1] as number) + cost,
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, (grid[i - 2]?.[j - 2] as number) + 1)
      }
      row[j] = value
    }
  }
  const distance = grid[a.length]?.[b.length] ?? Number.POSITIVE_INFINITY
  return distance <= max ? distance : Number.POSITIVE_INFINITY
}

/** Index terms sharing trigrams with the query term, kept only within edit distance 2. */
function fuzzyMatches(queryTerm: string, trigrams: Record<string, string[]>): string[] {
  if (queryTerm.length < 3 || queryTerm.length > MAX_TERM_LENGTH) return []
  const shared = new Map<string, number>()
  for (const trigram of trigramsOf(queryTerm)) {
    for (const term of trigrams[trigram] ?? []) {
      shared.set(term, (shared.get(term) ?? 0) + 1)
    }
  }
  const candidates = [...shared.entries()]
    .filter(([term]) => Math.abs(term.length - queryTerm.length) <= 2)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_FUZZY_CANDIDATES)
  const matches: string[] = []
  for (const [term] of candidates) {
    if (Number.isFinite(damerauLevenshtein(queryTerm, term, 2))) matches.push(term)
    if (matches.length >= MAX_FUZZY_MATCHES) break
  }
  return matches
}

/** Replace every whitespace character with a space, preserving offsets. */
function flattenWhitespace(text: string): string {
  return text.replace(/\s/gu, ' ')
}

function snippetFor(text: string, preferred: readonly string[]): SearchSnippet {
  const flat = flattenWhitespace(text)
  const lower = flat.toLowerCase()
  let at = -1
  for (const term of preferred) {
    const found = lower.indexOf(term)
    if (found >= 0 && (at < 0 || found < at)) at = found
  }
  if (at < 0) at = 0
  const start = Math.max(0, at - SNIPPET_LEAD)
  const end = Math.min(flat.length, start + SNIPPET_WINDOW)
  const head = start > 0 ? '…' : ''
  const tail = end < flat.length ? '…' : ''
  const body = flat.slice(start, end)
  const snippet = `${head}${body}${tail}`
  const snippetLower = snippet.toLowerCase()
  const highlights: SearchHighlight[] = []
  for (const term of preferred) {
    if (term.length === 0) continue
    let found = snippetLower.indexOf(term)
    while (found >= 0 && highlights.length < 8) {
      highlights.push({ start: found, end: found + term.length })
      found = snippetLower.indexOf(term, found + term.length)
    }
  }
  highlights.sort((a, b) => a.start - b.start || a.end - b.end)
  return { text: snippet, highlights }
}

function baseResult(doc: SearchIndexDocument, score: number, preferred: string[]): SearchResult {
  return {
    id: doc.id,
    title: doc.title,
    snippet: snippetFor(doc.text === '' ? doc.title : doc.text, preferred),
    score: Number(score.toFixed(4)),
    source: doc.source,
    mtime: doc.mtime,
    ...(doc.truncated === true ? { truncated: true } : {}),
  }
}

interface Expansion {
  queryTerm: string
  terms: string[]
}

function expandTerms(
  index: SearchIndex,
  queryTerms: string[],
  budget: () => boolean,
  onDegrade: () => void,
): ExpandingResult {
  const vocabulary = Object.keys(index.terms)
  const expansions: Expansion[] = []
  let fuzzy = false
  for (const queryTerm of queryTerms) {
    const ordered = vocabulary
      .filter((term) => term === queryTerm || term.startsWith(queryTerm))
      .sort((a, b) => {
        if ((a === queryTerm) !== (b === queryTerm)) return a === queryTerm ? -1 : 1
        if (a.length !== b.length) return a.length - b.length
        return a < b ? -1 : 1
      })
      .slice(0, MAX_PREFIX_EXPANSIONS)
    if (ordered.length > 0) {
      expansions.push({ queryTerm, terms: ordered })
      continue
    }
    if (budget()) {
      const fuzzyTerms = fuzzyMatches(queryTerm, index.trigrams)
      if (fuzzyTerms.length > 0) {
        expansions.push({ queryTerm, terms: fuzzyTerms })
        fuzzy = true
      }
      continue
    }
    onDegrade()
  }
  return { expansions, fuzzy }
}

interface ExpandingResult {
  expansions: Expansion[]
  fuzzy: boolean
}

function idfFor(df: number, docCount: number): number {
  return Math.log(1 + docCount / Math.max(1, df))
}

function titleHit(titleTokens: Set<string>, expansion: Expansion): boolean {
  for (const term of expansion.terms) {
    if (titleTokens.has(term)) return true
  }
  return false
}

/** Adjacent positions of the query's exact terms inside one document (phrase bonus). */
function phraseHit(index: SearchIndex, docIndex: number, queryTerms: string[]): boolean {
  if (queryTerms.length < 2) return false
  const exact = queryTerms.map((term) => index.terms[term])
  if (exact.some((entry) => entry === undefined)) return false
  const first = exact[0]?.postings[String(docIndex)] ?? []
  for (const position of first) {
    let matches = true
    for (let step = 1; step < exact.length; step++) {
      const positions = exact[step]?.postings[String(docIndex)] ?? []
      if (!positions.includes(position + step)) {
        matches = false
        break
      }
    }
    if (matches) return true
  }
  return false
}

/**
 * Rank the index for `query`. Empty/all-stopword queries return the most recent documents.
 */
export function querySearchIndex(
  index: SearchIndex,
  query: string,
  options: SearchQueryOptions = {},
): SearchQueryResult {
  const started = performance.now()
  const limit = Math.min(MAX_LIMIT, Math.max(1, options.limit ?? 20))
  const offset = Math.max(0, options.offset ?? 0)
  const budgetMs = Math.max(0, options.budgetMs ?? 20)
  const docs = index.documents
  const docCount = docs.length
  const elapsed = (): number => performance.now() - started
  let degraded = false

  const queryTerms = tokenizeQuery(query)
  if (queryTerms.length === 0) {
    const recent = docs
      .map((doc, position) => ({ doc, position }))
      .sort((a, b) => b.doc.mtime - a.doc.mtime || a.position - b.position)
      .slice(offset, offset + limit)
      .map(({ doc }) => baseResult(doc, 0, []))
    return { results: recent, degraded: false, tookMs: Math.round(elapsed()), docCount }
  }

  const { expansions } = expandTerms(
    index,
    queryTerms,
    () => elapsed() < budgetMs,
    () => {
      degraded = true
    },
  )

  interface Tally {
    score: number
    preferred: string[]
    position: number
  }
  const tallies = new Map<number, Tally>()

  for (const expansion of expansions) {
    for (const term of expansion.terms) {
      const entry = index.terms[term]
      if (entry === undefined) continue
      const weight = term === expansion.queryTerm ? 1 : 0.8
      const idf = idfFor(entry.df, docCount)
      for (const [rawDocIndex, positions] of Object.entries(entry.postings)) {
        const docIndex = Number(rawDocIndex)
        if (!Number.isInteger(docIndex) || docIndex < 0 || docIndex >= docCount) continue
        const tf = Math.max(1, positions.length)
        const contribution = (1 + Math.log(tf)) * idf * weight
        const tally = tallies.get(docIndex)
        if (tally === undefined) {
          tallies.set(docIndex, { score: contribution, preferred: [term], position: docIndex })
        } else {
          tally.score += contribution
          if (!tally.preferred.includes(term)) tally.preferred.push(term)
        }
      }
    }
  }

  // Title boost: ×3 when any expanded term is a title token.
  for (const [docIndex, tally] of tallies) {
    const doc = docs[docIndex]
    if (doc === undefined) continue
    const titleTokens = new Set(tokenizeQuery(doc.title))
    for (const expansion of expansions) {
      if (titleHit(titleTokens, expansion)) {
        tally.score *= 3
        break
      }
    }
    if (phraseHit(index, docIndex, queryTerms)) tally.score *= 2
    void tally.position
  }

  const ranked = [...tallies.entries()]
    .sort((a, b) => {
      if (b[1].score !== a[1].score) return b[1].score - a[1].score
      const left = docs[a[0]]
      const right = docs[b[0]]
      const byMtime = (right?.mtime ?? 0) - (left?.mtime ?? 0)
      if (byMtime !== 0) return byMtime
      return (left?.id ?? '') < (right?.id ?? '') ? -1 : 1
    })
    .slice(offset, offset + limit)

  const results = ranked.map(([docIndex, tally]) => {
    const doc = docs[docIndex] as SearchIndexDocument
    return baseResult(doc, tally.score, tally.preferred)
  })

  if (elapsed() > budgetMs) degraded = true
  return { results, degraded, tookMs: Math.round(elapsed()), docCount }
}
