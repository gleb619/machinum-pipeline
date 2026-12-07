import type { ReportedTerm } from '@mt/core'
import { StructuredReplyParseError, parseStructuredReply } from '../core/prompt-blocks.js'
import type { StructuredReplyEntry } from '../core/prompt-blocks.js'
import { cleanTranslation, parseReportedTerms } from './translation-prompt.js'
import type { TranslateWorkMode } from './translation-prompt.js'

/** Parsed model reply of a translation request. */
export interface ParsedTranslation {
  /** Translated lines in input order (line 1 first). */
  lines: string[]
}

/** Thrown when a structured reply cannot be parsed; `retryable` so the engine retries. */
export class TranslationReplyParseError extends Error {
  readonly retryable = true
  constructor(
    readonly mode: TranslateWorkMode,
    message: string,
  ) {
    super(`${mode} reply parse error: ${message}`)
    this.name = 'TranslationReplyParseError'
  }
}

/**
 * Parses a model reply for a translation unit built by `buildTranslationPrompt` (per work mode):
 *
 * - `plain` — `cleanTranslation` of the whole reply.
 * - `xml` — `<result><id>N</id><translated>…</translated></result>` blocks are extracted tolerantly
 *   (prose/`<think>` noise around the XML is ignored), sorted by numeric id; missing/duplicate ids
 *   throw a retryable {@link TranslationReplyParseError}.
 * - `properties` — `N=translation` lines, sorted by numeric key; missing/duplicate keys throw a
 *   retryable {@link TranslationReplyParseError}.
 *
 * The structured-mode extraction and the contiguous 1..N check live in the shared
 * {@link parseStructuredReply} (`src/core/prompt-blocks.ts`), also used by the proofread tools.
 */
export function parseTranslationReply(reply: string, mode: TranslateWorkMode): ParsedTranslation {
  if (mode === 'plain') return { lines: cleanTranslation(reply).split('\n') }
  try {
    return { lines: parseStructuredReply(reply, mode) }
  } catch (err) {
    if (err instanceof StructuredReplyParseError) {
      throw new TranslationReplyParseError(mode, err.detail)
    }
    throw err
  }
}

/** A translation reply split into its translatable text and its reported terms. */
export interface ParsedReply {
  /** Translated text with the reasoning/`<term>`/`<terms>` metadata removed. */
  clean: string
  /** Terms the model reported in `<terms>` blocks; `[]` when there is nothing to report. */
  terms: ReportedTerm[]
}

/**
 * The one seam for consuming a translation reply: it reads the `<terms>` report BEFORE the text is
 * cleaned, because cleaning deletes the block and the report is then unrecoverable. `clean` is
 * {@link cleanTranslation} of the reply in `plain` mode (default) and the joined translated lines
 * in the structured modes (same as {@link ask} returns). Malformed reports are dropped, never thrown.
 */
export function parseReply(reply: string, mode: TranslateWorkMode = 'plain'): ParsedReply {
  const terms = parseReportedTerms(reply)
  if (mode === 'plain') return { clean: cleanTranslation(reply), terms }
  return { clean: parseTranslationReply(reply, mode).lines.join('\n'), terms }
}

// ---------------------------------------------------------------------------
// Block replies (xml mode, several source lines per request)
// ---------------------------------------------------------------------------

/**
 * Thrown when an `xml` block reply cannot be mapped onto its block line by line. `retryable` so
 * the engine retries the step, like every other reply-parse failure here.
 */
export class BlockIdSetError extends Error {
  readonly retryable = true
  constructor(message: string) {
    super(`block reply id set error: ${message}`)
    this.name = 'BlockIdSetError'
  }
}

/**
 * The `<result>` entries an `xml` block reply carries, after the reply's metadata is removed
 * ({@link cleanTranslation}): one per `<result>` opener, keyed by the `<id>` and valued by the
 * `<translated>` child, in document order, values untrimmed. Empty when the reply carries no
 * `<result>` opener.
 *
 * An entry is delimited by the next opener, so a reply that opens `<result>` on every line and
 * closes only the last — gemma-4-12B did this on 2 of 9 measured block prompts, and again with
 * `</translated>` missing on some entries — still yields one entry per id. The value ends at any
 * closing tag, because the model also mistyped the wrapper as `</related>` (2026-12-07 ch6) and
 * the tail then ran to the end of the reply with its `</context>`. A segment without an `<id>` or a
 * `<translated>` child is dropped, so a merged entry (two ids in one `<result>`) still fails the
 * set check: the id set is what guards against a shift, never the tags.
 */
export function blockReplyEntries(reply: string): StructuredReplyEntry[] {
  const content = cleanTranslation(reply)
  const openers = [...content.matchAll(/<result\b[^>]*>/g)]
  const out: StructuredReplyEntry[] = []
  for (let i = 0; i < openers.length; i++) {
    const opener = openers[i]
    const next = openers[i + 1]
    if (!opener) continue
    const start = (opener.index ?? 0) + opener[0].length
    const end = next ? (next.index ?? content.length) : content.length
    const segment = content.slice(start, end)
    const id = /<id>\s*(\d+)\s*<\/id>/.exec(segment)
    const value = /<translated>([\s\S]*?)(?:<\/[a-z][\w-]*>|$)/i.exec(segment)
    if (!id || !value) continue
    out.push({ key: Number(id[1] ?? ''), value: (value[1] ?? '').trimEnd() })
  }
  return out
}

/**
 * Rejects a block reply whose distinct `<id>`s do not cover the set `1..count` (`count` = the
 * number of source lines in the block): a missing or out-of-range id throws a retryable
 * {@link BlockIdSetError}, so none of that reply's entries may be used.
 *
 * Why the whole reply, not just the lines with no id: the model merges two source lines into one
 * entry and then renumbers, so the ids it returns are not a subset of the truth. The measured
 * chapter-11 reply of the 2026-11 terms run came back with ids 1-14 for 15 lines and id 7 already
 * carrying source line 8. Keying by the reply's own id only protects against reordering; the
 * shift survives into the finished chapter while its line count stays correct, so no count-parity
 * or per-line linter downstream can see it.
 *
 * A repeated id is not that defect: the model returns a second translation for a line it already
 * covered, and the distinct ids still name the truth, so the extra entry does not reject the
 * block. `blockCandidates` drops the repeated id's line to the per-line re-ask and keeps the
 * other lines of the block; a merged entry whose `<translated>` spans several source lines still
 * fails the multi-line value check there.
 *
 * A reply with no `<id>` at all stays silent: it makes no id claim, so its document order is the
 * caller's to interpret.
 */
export function assertCompleteBlockIdSet(reply: string, count: number): void {
  const entries = blockReplyEntries(reply)
  if (entries.length === 0) return
  const seen = new Set<number>()
  for (const { key } of entries) {
    if (key < 1 || key > count) {
      throw new BlockIdSetError(
        `id ${key} outside 1..${count} (${entries.length} entries for ${count} lines)`,
      )
    }
    seen.add(key)
  }
  if (seen.size !== count) {
    const missing: number[] = []
    for (let id = 1; id <= count; id++) {
      if (!seen.has(id)) missing.push(id)
    }
    throw new BlockIdSetError(
      `missing id(s) ${missing.join(', ')} (${seen.size} of ${count} lines covered)`,
    )
  }
}
