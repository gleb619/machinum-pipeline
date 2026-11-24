/**
 * Token heuristics and low-level line splitting shared by the text-split helpers.
 */

export const CHARS_PER_TOKEN_HEURISTIC = 4
export const DEFAULT_CHUNK_TARGET = 6_000
export const DEFAULT_LINE_MAX_TOKENS = 2_000
export const DEFAULT_SENTENCE_MAX_CHARS = 4_000
export const DEFAULT_OVERLAP_CHARS = 0
export const BALANCE_ALLOWED_DEVIATION = 0.05
export const DEFAULT_CHUNK_SEPARATOR = '---'
export const SENTENCE_END_RE = /[.!?](?:\s|$)/g
export const DECORATIVE_LINE_RE = /^[\s*~=_\-#+•·■-◿★☆※♦—–.]{3,}$/

/**
 * Heuristic fallback: ~4 characters per token.
 */
export function heuristicTokenCount(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN_HEURISTIC)
}

export type TokenCountFn = (text: string) => number

/** Raw line split on CR/LF. Empty lines are preserved. */
export function splitLines(text: string): string[] {
  const lines: string[] = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\r' || ch === '\n') {
      lines.push(text.slice(start, i))
      start = i + 1
      if (ch === '\r' && text[i + 1] === '\n') i++
    }
  }
  lines.push(text.slice(start))
  return lines
}
