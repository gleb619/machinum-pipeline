import type { ReportedTerm } from '@mt/core'
import { StructuredReplyParseError, parseStructuredReply } from '../core/prompt-blocks.js'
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
