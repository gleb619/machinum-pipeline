import { SENTENCE_END } from '../constants.js'
import type { LanguageToolMatch, NormalizedIssue } from './languagetool.js'

/**
 * Character-offset chunker for `/v2/check`: splits a document into pieces of at most
 * `maxChars`, preferring paragraph then sentence boundaries, and falling back to a hard
 * character split. Every chunk carries its offsets into the original text so matches can
 * be mapped back to global positions.
 */

export interface TextChunk {
  id: string
  text: string
  /** Offset of `text[0]` in the original document. */
  startOffset: number
  /** Offset one past the last character of `text`. */
  endOffset: number
}

export interface ChunkTextOptions {
  /** Maximum characters per chunk. */
  maxChars: number
  /** Characters shared with the previous chunk. Default 0. */
  overlap?: number
}

interface Span {
  start: number
  end: number
}

function lineEndAt(text: string, from: number): number {
  const newline = text.indexOf('\n', from)
  return newline === -1 ? text.length : newline
}

/** Paragraph spans: blank-line separated blocks, trailing blank lines excluded. */
function splitParagraphSpans(text: string): Span[] {
  const spans: Span[] = []
  let cursor = 0

  while (cursor < text.length) {
    while (cursor < text.length) {
      const end = lineEndAt(text, cursor)
      if (text.slice(cursor, end).trim() !== '') break
      cursor = end + 1
    }
    if (cursor >= text.length) break

    const start = cursor
    let end = cursor
    while (cursor < text.length) {
      const lineEnd = lineEndAt(text, cursor)
      const line = text.slice(cursor, lineEnd)
      if (cursor > start && line.trim() === '') break
      if (line.trim() !== '') end = lineEnd
      cursor = lineEnd + 1
    }
    if (end > start) spans.push({ start, end })
  }

  return spans
}

/** Sentence spans inside `[from, to)`; the terminator (and its trailing space) stays. */
function splitSentenceSpans(text: string, from: number, to: number): Span[] {
  const spans: Span[] = []
  const slice = text.slice(from, to)
  let cursor = 0
  for (const match of slice.matchAll(SENTENCE_END)) {
    const end = (match.index ?? 0) + match[0].length
    if (end > cursor) spans.push({ start: from + cursor, end: from + end })
    cursor = end
  }
  if (cursor < slice.length) spans.push({ start: from + cursor, end: to })
  return spans
}

/** Hard split of an over-long span, preferring a whitespace boundary. */
function hardSplit(text: string, span: Span, maxChars: number): Span[] {
  const pieces: Span[] = []
  let start = span.start
  while (span.end - start > maxChars) {
    let end = start + maxChars
    const window = text.slice(start, end)
    const lastSpace = window.search(/\s\S*$/)
    if (lastSpace > 0) end = start + lastSpace
    pieces.push({ start, end })
    start = end
    while (start < span.end && /\s/.test(text.charAt(start))) start++
  }
  if (start < span.end) pieces.push({ start, end: span.end })
  return pieces
}

/** Build the non-overlapping packing spans. */
function packSpans(text: string, maxChars: number): Span[] {
  const units: Span[] = []
  for (const paragraph of splitParagraphSpans(text)) {
    if (paragraph.end - paragraph.start <= maxChars) {
      units.push(paragraph)
      continue
    }
    for (const sentence of splitSentenceSpans(text, paragraph.start, paragraph.end)) {
      if (sentence.end - sentence.start <= maxChars) units.push(sentence)
      else units.push(...hardSplit(text, sentence, maxChars))
    }
  }

  const chunks: Span[] = []
  let current: Span | undefined
  for (const unit of units) {
    if (current === undefined) {
      current = { start: unit.start, end: unit.end }
      continue
    }
    if (unit.end - current.start > maxChars) {
      chunks.push(current)
      current = { start: unit.start, end: unit.end }
    } else {
      current.end = unit.end
    }
  }
  if (current !== undefined) chunks.push(current)
  return chunks
}

/**
 * Split `text` into chunks of at most `maxChars` characters (paragraph → sentence → hard
 * split). With `overlap > 0` each chunk additionally reaches back into the previous one.
 */
export function chunkText(text: string, options: ChunkTextOptions): TextChunk[] {
  if (text.trim() === '') return []
  const maxChars = Math.max(1, Math.floor(options.maxChars))
  const overlap = Math.max(0, Math.floor(options.overlap ?? 0))
  const spans = packSpans(text, maxChars)

  const chunks: TextChunk[] = []
  for (let index = 0; index < spans.length; index++) {
    const span = spans[index]
    if (span === undefined) continue
    let start = span.start
    const previous = index > 0 ? spans[index - 1] : undefined
    if (previous !== undefined && overlap > 0) {
      start = Math.max(previous.start + 1, span.start - overlap)
    }
    chunks.push({
      id: `chunk-${index}`,
      text: text.slice(start, span.end),
      startOffset: start,
      endOffset: span.end,
    })
  }
  return chunks
}

/** Map a match inside `chunk` to a document-global issue. */
export function mapMatchToIssue(
  match: LanguageToolMatch,
  chunk: TextChunk,
  itemIndex?: number,
): NormalizedIssue {
  const issue: NormalizedIssue = {
    ruleId: match.rule?.id ?? 'UNKNOWN',
    category: match.rule?.category?.id ?? match.rule?.category?.name ?? 'unknown',
    message: match.message,
    globalOffset: chunk.startOffset + match.offset,
    length: match.length,
    text: chunk.text.slice(match.offset, match.offset + match.length),
    replacements: (match.replacements ?? []).map((replacement) => replacement.value),
  }
  if (match.shortMessage !== undefined) issue.shortMessage = match.shortMessage
  if (match.sentence !== undefined) issue.sentence = match.sentence
  if (match.rule?.issueType !== undefined) issue.issueType = match.rule.issueType
  if (itemIndex !== undefined) issue.itemIndex = itemIndex
  return issue
}

/** Drop duplicates produced by overlapping chunks (`offset:length:ruleId`). */
export function dedupeIssues(issues: NormalizedIssue[]): NormalizedIssue[] {
  const seen = new Set<string>()
  const unique: NormalizedIssue[] = []
  for (const issue of issues) {
    const key = `${issue.itemIndex ?? 0}:${issue.globalOffset}:${issue.length}:${issue.ruleId}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(issue)
  }
  return unique
}
