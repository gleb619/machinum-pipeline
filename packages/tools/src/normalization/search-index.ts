import { createHash } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import {
  category,
  defineTool,
  itemArg,
  itemOf,
  setVariable,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, ExchangeMeta, ToolContext } from '@mt/core'
import { atomicWriteFile, ensureParentDir } from '../core/fs-write.js'
import { tokenizeIndexText } from './tokenize-index.js'

/**
 * Search-index pipeline tools (T423).
 *
 * `extractSearchDoc` normalises one envelope into a plain document (id, title, text, mtime,
 * source). `buildSearchIndex` accumulates those documents per run, tokenizes them offline and
 * writes a versioned JSON index (`<project>/.mt/index/search.json`) that the webui/TUI query
 * without any network access.
 *
 * No LLM, no network — deterministic for the same document sequence.
 */

/** Version of the on-disk index document. Readers reject anything else as "no index". */
export const SEARCH_INDEX_VERSION = 1

/** Variable holding the built index document. */
export const VAR_SEARCH_INDEX = 'searchIndex'

/** Default per-document text cap (characters kept for snippets). */
export const DEFAULT_MAX_DOC_CHARS = 16 * 1024
/** Default maximum number of documents kept. */
export const DEFAULT_MAX_DOCUMENTS = 50_000
/** Default maximum serialized index size (bytes). */
export const DEFAULT_MAX_INDEX_BYTES = 50 * 1024 * 1024

export type SearchDocKind = 'event' | 'jsonl' | 'buffer'

/** One indexable document. */
export interface SearchDocInput {
  id: string
  title: string
  text: string
  mtime: number
  lang?: string
  source: { kind: SearchDocKind; ref: string; id: string }
  /** Extracted but not indexable (empty/non-text). */
  skipped?: boolean
  /** Set on stored documents whose text hit `maxDocChars`. */
  truncated?: boolean
}

/** Term postings: document index → token positions. */
export interface SearchIndexTerm {
  df: number
  postings: Record<string, number[]>
}

/** The versioned JSON document written to `.mt/index/search.json`. */
export interface SearchIndexDocument {
  version: number
  builtAt: string
  projectRootHash: string
  documents: SearchDocInput[]
  terms: Record<string, SearchIndexTerm>
  trigrams: Record<string, string[]>
  meta: {
    docCount: number
    dropped: number
    maxDocChars: number
  }
}

/** Options of {@link defineBuildSearchIndex}. */
export interface BuildSearchIndexOptions {
  /** Output file; relative paths resolve against the run's project root. */
  outFile?: string
  /** Per-document text cap in characters. Default: 16 KiB. */
  maxDocChars?: number
  /** Maximum documents kept; the oldest by mtime drop past the cap. Default: 50 000. */
  maxDocuments?: number
  /** Maximum serialized index size; the oldest documents drop past the cap. */
  maxIndexBytes?: number
  /** Project root hashed into the document (readers use it as a stable identity). */
  projectRoot?: string
  /** Store document text (snippet source). Default: true; `false` keeps terms only. */
  storeText?: boolean
  /** Clock override for deterministic tests. */
  now?: () => Date
}

const TEXT_FIELDS = ['text', 'body', 'content', 'markdown', 'summary'] as const
const TITLE_FIELDS = ['title', 'name', 'chapterTitle'] as const
const ID_FIELDS = ['id', 'chapterId', 'docId', 'slug'] as const

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function stringField(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return undefined
}

/** Event envelopes delivered by `events://` wrap their payload in `BusEvent`. */
function eventPayload(value: unknown): unknown {
  const record = asRecord(value)
  if (record === undefined) return value
  if (typeof record.type === 'string' && ('payload' in record || 'ts' in record)) {
    return record.payload ?? value
  }
  return value
}

function metaString(meta: ExchangeMeta, key: string): string | undefined {
  const value = meta[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function parseTime(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function firstLine(text: string): string {
  const line = text.split(/\r?\n/).find((entry) => entry.trim() !== '') ?? ''
  return line
    .replace(/^#+\s*/, '')
    .trim()
    .slice(0, 160)
}

function sourceOf(
  meta: ExchangeMeta,
  id: string,
  explicit?: { kind?: unknown; ref?: unknown; id?: unknown },
): SearchDocInput['source'] {
  const eventName = metaString(meta, 'eventName')
  const rawKind = explicit?.kind ?? metaString(meta, 'sourceKind')
  const kind: SearchDocKind =
    eventName !== undefined
      ? 'event'
      : rawKind === 'event' || rawKind === 'buffer' || rawKind === 'jsonl'
        ? rawKind
        : 'jsonl'
  const ref =
    (typeof explicit?.ref === 'string' && explicit.ref) ||
    eventName ||
    metaString(meta, 'sourceFile') ||
    id
  const sourceId = (typeof explicit?.id === 'string' && explicit.id) || id
  return { kind, ref, id: sourceId }
}

function isSearchDoc(value: unknown): value is SearchDocInput {
  const record = asRecord(value)
  return (
    record !== undefined &&
    typeof record.id === 'string' &&
    typeof record.text === 'string' &&
    typeof record.title === 'string' &&
    typeof record.mtime === 'number' &&
    asRecord(record.source) !== undefined
  )
}

/**
 * Normalise one payload into a {@link SearchDocInput}. Already-normalised documents pass
 * through; a string or a common object shape (`text`/`body`/`content`/`markdown`) is mapped.
 */
export function normalizeSearchDoc(
  value: unknown,
  meta: ExchangeMeta,
  fallbackId: string,
): SearchDocInput {
  if (isSearchDoc(value)) return value
  const payload = eventPayload(value)
  const record = asRecord(payload)

  if (typeof payload === 'string') {
    const text = payload
    return {
      id: fallbackId,
      title: firstLine(text),
      text,
      mtime: parseTime(meta.eventTs) ?? 0,
      source: sourceOf(meta, fallbackId),
      ...(text.trim() === '' ? { skipped: true } : {}),
    }
  }

  if (record === undefined) {
    return {
      id: fallbackId,
      title: '',
      text: '',
      mtime: parseTime(meta.eventTs) ?? 0,
      source: sourceOf(meta, fallbackId),
      skipped: true,
    }
  }

  const text =
    stringField(record, TEXT_FIELDS) ??
    (typeof record.item === 'string' ? record.item : undefined) ??
    ''
  const id = stringField(record, ID_FIELDS) ?? fallbackId
  const title = stringField(record, TITLE_FIELDS) ?? (text.trim() === '' ? '' : firstLine(text))
  const explicitSource = asRecord(record.source)
  return {
    id,
    title,
    text,
    mtime:
      parseTime(record.mtime) ??
      parseTime(record.mtimeMs) ??
      parseTime(record.updatedAt) ??
      parseTime(record.ts) ??
      parseTime(meta.eventTs) ??
      0,
    ...(stringField(record, ['lang', 'language']) === undefined
      ? {}
      : { lang: stringField(record, ['lang', 'language']) }),
    source: sourceOf(meta, id, explicitSource),
    ...(text.trim() === '' ? { skipped: true } : {}),
  }
}

/**
 * Tool: shape one envelope into a search document.
 *
 * Event payloads, JSONL artifact lines and plain strings all become
 * `{ id, title, text, mtime, source }`; binary/non-text items are marked `skipped` and logged
 * with one WARN line, so the indexer can ignore them without failing the run.
 */
export function defineExtractSearchDoc() {
  return defineTool<unknown, SearchDocInput>({
    name: 'extract-search-doc',
    version: '1.0.0',
    description:
      'Shapes an event/artifact/string payload into a search document (id, title, text, ' +
      'mtime, source); non-text items are marked skipped.',
    annotations: [
      tool('TL287', {
        name: 'extract-search-doc',
        description: 'Normalises one payload into an indexable search document.',
        refs: [],
      }),
      category(['search', 'extractor']),
    ],
    args: [
      itemArg({
        type: 'unknown',
        description: 'event payload, artifact object or plain text',
      }),
    ],
    async invoke(env: Exchange<unknown>, ctx: ToolContext): Promise<Exchange<SearchDocInput>> {
      const doc = normalizeSearchDoc(itemOf(env), env.meta, env.id)
      if (doc.skipped === true) {
        ctx.run.logger.warn(`[search] skipped non-text item id=${doc.id}`)
      }
      return withItem(env, doc)
    },
  })
}

interface IndexState {
  docs: Map<string, SearchDocInput>
  dropped: number
}

/** Per-run accumulators. Tools are process-wide; runs may execute concurrently. */
const states = new Map<string, IndexState>()

/** Drop every accumulator (tests, or a long-lived process after a manual reset). */
export function resetSearchIndexState(): void {
  states.clear()
}

function stateFor(ctx: ToolContext, outFile: string): IndexState {
  const key = `${ctx.run.runId}\0${outFile}`
  let state = states.get(key)
  if (state === undefined) {
    // No close hook exists, so bound the process-wide map: a long-lived server rebuilding the
    // index repeatedly must not keep every run's accumulator alive.
    if (states.size >= 16) {
      const oldest = states.keys().next().value
      if (oldest !== undefined) states.delete(oldest)
    }
    state = { docs: new Map(), dropped: 0 }
    states.set(key, state)
  }
  return state
}

function capText(text: string, maxDocChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxDocChars) return { text, truncated: false }
  return { text: text.slice(0, maxDocChars), truncated: true }
}

/** Every 3-character window of a term (terms shorter than 3 contribute nothing). */
export function trigramsOf(term: string): string[] {
  if (term.length < 3) return []
  const out: string[] = []
  for (let index = 0; index + 3 <= term.length; index++) {
    out.push(term.slice(index, index + 3))
  }
  return out
}

function sortedRecord<T>(
  entries: Iterable<[string, T]>,
  compare: (a: string, b: string) => number,
) {
  const record: Record<string, T> = {}
  for (const [key, value] of [...entries].sort((a, b) => compare(a[0], b[0]))) {
    record[key] = value
  }
  return record
}

function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function documentOf(
  doc: SearchDocInput,
  index: number,
  terms: Map<string, Map<number, number[]>>,
  maxDocChars: number,
  storeText: boolean,
): SearchDocInput {
  const { text, truncated } = capText(doc.text, maxDocChars)
  const tokens = tokenizeIndexText(text)
  for (const [position, token] of tokens.entries()) {
    let postings = terms.get(token)
    if (postings === undefined) {
      postings = new Map()
      terms.set(token, postings)
    }
    const positions = postings.get(index)
    if (positions === undefined) postings.set(index, [position])
    else positions.push(position)
  }
  return {
    ...doc,
    text: storeText ? text : '',
    ...(truncated ? { truncated: true } : {}),
  }
}

function serialize(index: SearchIndexDocument): string {
  return `${JSON.stringify(index, null, 2)}\n`
}

/**
 * Pure index build: documents in, versioned {@link SearchIndexDocument} out.
 *
 * Caps apply in order: text per document, document count, serialized size. Dropped documents
 * are counted in `meta.dropped`; determinism holds for the same document sequence and clock.
 */
export function buildSearchIndexDocument(
  docs: readonly SearchDocInput[],
  options: BuildSearchIndexOptions = {},
): SearchIndexDocument {
  const maxDocChars = Math.max(1, options.maxDocChars ?? DEFAULT_MAX_DOC_CHARS)
  const maxDocuments = Math.max(1, options.maxDocuments ?? DEFAULT_MAX_DOCUMENTS)
  const maxIndexBytes = Math.max(1, options.maxIndexBytes ?? DEFAULT_MAX_INDEX_BYTES)
  const storeText = options.storeText !== false
  const root = options.projectRoot ?? ''
  const builtAt = (options.now ?? (() => new Date()))().toISOString()

  const kept = docs.slice(0, maxDocuments)
  let dropped = docs.length - kept.length

  const assemble = (): SearchIndexDocument => {
    const terms = new Map<string, Map<number, number[]>>()
    const documents = kept.map((doc, index) =>
      documentOf(doc, index, terms, maxDocChars, storeText),
    )
    const termRecord: Record<string, SearchIndexTerm> = {}
    for (const [term, postings] of [...terms.entries()].sort((a, b) => byCodePoint(a[0], b[0]))) {
      const byDoc: Record<string, number[]> = {}
      for (const [docIndex, positions] of [...postings.entries()].sort((a, b) => a[0] - b[0])) {
        byDoc[String(docIndex)] = positions
      }
      termRecord[term] = { df: postings.size, postings: byDoc }
    }
    const trigramEntries = new Map<string, Set<string>>()
    for (const term of Object.keys(termRecord)) {
      for (const trigram of trigramsOf(term)) {
        let bucket = trigramEntries.get(trigram)
        if (bucket === undefined) {
          bucket = new Set()
          trigramEntries.set(trigram, bucket)
        }
        bucket.add(term)
      }
    }
    const trigrams: Record<string, string[]> = {}
    for (const [trigram, bucket] of [...trigramEntries.entries()].sort((a, b) =>
      byCodePoint(a[0], b[0]),
    )) {
      trigrams[trigram] = [...bucket].sort(byCodePoint)
    }
    return {
      version: SEARCH_INDEX_VERSION,
      builtAt,
      projectRootHash: createHash('sha256').update(root, 'utf8').digest('hex').slice(0, 8),
      documents,
      terms: sortedRecord(Object.entries(termRecord), byCodePoint),
      trigrams,
      meta: { docCount: documents.length, dropped, maxDocChars },
    }
  }

  let index = assemble()
  // Size cap: drop the oldest documents in 10% batches until the serialized index fits.
  while (Buffer.byteLength(serialize(index), 'utf8') > maxIndexBytes && kept.length > 0) {
    const dropCount = Math.max(1, Math.floor(kept.length * 0.1))
    const byAge = [...kept].sort((a, b) => a.mtime - b.mtime)
    const drop = new Set(byAge.slice(0, dropCount))
    for (let position = kept.length - 1; position >= 0; position--) {
      if (drop.has(kept[position] as SearchDocInput)) kept.splice(position, 1)
    }
    dropped += drop.size
    index = assemble()
  }
  return index
}

/**
 * Tool: accumulate documents and write the versioned search index.
 *
 * Each invocation consumes one envelope or one batch package, adds its documents to the
 * run-scoped state, rebuilds the JSON document and atomically rewrites `outFile` — the last
 * batch therefore leaves the complete index in place. The document is also the output payload
 * and the `searchIndex` variable.
 */
export function defineBuildSearchIndex(options: BuildSearchIndexOptions = {}) {
  return defineTool<unknown, SearchIndexDocument>({
    name: 'build-search-index',
    version: '1.0.0',
    description:
      'Accumulates search documents, builds a versioned term/trigram JSON index (capped, ' +
      'deterministic) and writes it atomically to .mt/index/search.json.',
    annotations: [
      tool('TL288', {
        name: 'build-search-index',
        description: 'Builds and atomically writes the versioned offline search index.',
        refs: [],
      }),
      category(['search']),
    ],
    args: [
      itemArg({
        type: 'unknown',
        description: 'search document, document array or batch package',
      }),
      variableArg({
        name: VAR_SEARCH_INDEX,
        type: 'object',
        direction: 'out',
        description: 'the versioned SearchIndexDocument',
      }),
    ],
    async invoke(env: Exchange<unknown>, ctx: ToolContext): Promise<Exchange<SearchIndexDocument>> {
      const outFile =
        options.outFile === undefined
          ? join(ctx.run.global.project.root, '.mt', 'index', 'search.json')
          : isAbsolute(options.outFile)
            ? options.outFile
            : join(ctx.run.global.project.root, options.outFile)
      const state = stateFor(ctx, outFile)
      const payload = itemOf(env)
      const items = env.items ?? (Array.isArray(payload) ? payload : [payload])
      for (const item of items) {
        const doc = normalizeSearchDoc(item, env.meta, env.id)
        if (doc.skipped === true || doc.text.trim() === '') continue
        state.docs.set(doc.id, doc)
      }
      const index = buildSearchIndexDocument([...state.docs.values()], {
        ...options,
        projectRoot: ctx.run.global.project.root,
        outFile,
      })
      await ensureParentDir(outFile)
      await atomicWriteFile(outFile, serialize(index))
      return setVariable(withItem(env, index), VAR_SEARCH_INDEX, index)
    },
  })
}

/** Alias of {@link defineExtractSearchDoc}. */
export const extractSearchDoc = defineExtractSearchDoc()
/** Alias of {@link defineBuildSearchIndex}. */
export const buildSearchIndex = defineBuildSearchIndex()
