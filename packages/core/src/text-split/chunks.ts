import type { SplitIntoChunksOptions } from '../types.js'
import {
  DECORATIVE_LINE_RE,
  DEFAULT_CHUNK_SEPARATOR,
  DEFAULT_CHUNK_TARGET,
  type TokenCountFn,
  heuristicTokenCount,
} from './tokens.js'

/** True when the line is exactly the separator (surrounding whitespace ignored). */
export function isSeparatorLine(line: string, separator: string): boolean {
  return line.trim() === separator
}

/** True when the text contains at least one separator line. */
export function hasSeparators(text: string, separator: string): boolean {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .some((line) => isSeparatorLine(line, separator))
}

/**
 * Remove every line that is only the separator, plus other decorative-only lines
 * (`***`, `~~~`, `___`, ...), and collapse the blank-line runs left behind.
 */
export function stripSeparators(text: string, separator = DEFAULT_CHUNK_SEPARATOR): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !isSeparatorLine(line, separator) && !DECORATIVE_LINE_RE.test(line))

  const out: string[] = []
  for (const line of lines) {
    if (line.trim() === '' && (out.length === 0 || out.at(-1)?.trim() === '')) continue
    out.push(line)
  }
  while (out.at(-1)?.trim() === '') out.pop()
  return out.join('\n')
}

/**
 * Greedy-pack units into token-bounded chunks joined by `join`. Units are never split;
 * the joined text is re-measured so the delimiter cannot push a chunk over budget.
 */
function packUnits(
  units: string[],
  targetTokens: number,
  count: TokenCountFn,
  join: string,
): string[] {
  const chunks: string[] = []
  let current = ''

  for (const unit of units) {
    const next = current ? `${current}${join}${unit}` : unit
    if (current && count(next) > targetTokens) {
      chunks.push(current)
      current = unit
    } else {
      current = next
    }
  }

  if (current.trim()) chunks.push(current)
  return chunks
}

/**
 * Split an over-budget paragraph at line boundaries; a line that is still over budget
 * falls back to whole-word chunks (never cut mid-word).
 */
function splitLongParagraph(
  paragraph: string,
  targetTokens: number,
  count: TokenCountFn,
): string[] {
  const lines = paragraph
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  const pieces: string[] = []
  for (const line of lines) {
    if (count(line) <= targetTokens) {
      pieces.push(line)
    } else {
      const words = line.split(/\s+/).filter((word) => word.length > 0)
      pieces.push(...packUnits(words, targetTokens, count, ' '))
    }
  }
  return packUnits(pieces, targetTokens, count, '\n')
}

/**
 * Strip separators, then split text into chunks of at most `targetTokens` each.
 * Paragraph boundaries are preferred, line boundaries next, and a single over-long line
 * is split at word boundaries. Text is never lost, reordered, or cut mid-word; an empty
 * result means the cleaned input was empty.
 */
export function splitIntoChunks(text: string, options: SplitIntoChunksOptions = {}): string[] {
  const { targetTokens = DEFAULT_CHUNK_TARGET, count = heuristicTokenCount } = options
  const cleaned = stripSeparators(text)
  if (!cleaned.trim()) return []
  if (count(cleaned) <= targetTokens) return [cleaned]

  const units: string[] = []
  for (const paragraph of cleaned.split(/\n\n+/).filter((part) => part.trim())) {
    if (count(paragraph) <= targetTokens) {
      units.push(paragraph)
    } else {
      units.push(...splitLongParagraph(paragraph, targetTokens, count))
    }
  }
  return packUnits(units, targetTokens, count, '\n\n')
}

/** Join chunks into one fixated text: `chunkA\n\n---\n\nchunkB...`. */
export function joinChunks(chunks: string[], separator = DEFAULT_CHUNK_SEPARATOR): string {
  return chunks
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0)
    .join(`\n\n${separator}\n\n`)
}

/**
 * Inverse of {@link joinChunks}: split fixated text on separator lines and return the
 * chunks as-is (trimmed, empty chunks dropped). Text without separator lines parses to
 * a single chunk (or none when empty).
 */
export function parseChunks(text: string, separator = DEFAULT_CHUNK_SEPARATOR): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const chunks: string[] = []
  let current: string[] = []

  const flush = (): void => {
    const chunk = current.join('\n').trim()
    if (chunk) chunks.push(chunk)
    current = []
  }

  for (const line of lines) {
    if (isSeparatorLine(line, separator)) {
      flush()
    } else {
      current.push(line)
    }
  }
  flush()
  return chunks
}
