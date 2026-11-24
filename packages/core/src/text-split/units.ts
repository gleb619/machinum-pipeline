import { SENTENCE_END_RE, splitLines } from './tokens.js'

/**
 * Paragraph-level units: split on blank-line runs, trim each unit and drop blanks.
 */
export function splitParagraphUnits(text: string): string[] {
  return text
    .split(/\n(?:[ \t]*\n)+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

/**
 * Line-level units: split on CR/LF, trim each unit and drop blanks.
 */
export function splitLineUnits(text: string): string[] {
  return splitLines(text)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/**
 * Sentence-level units: split after `.` / `!` / `?`, trim each unit and drop blanks.
 * A sentence is never cut: the terminator stays with its text.
 */
export function splitSentenceUnits(text: string): string[] {
  if (!text.trim()) return []
  const sentences: string[] = []
  let cursor = 0
  for (const match of text.matchAll(SENTENCE_END_RE)) {
    const end = (match.index ?? 0) + match[0].length
    sentences.push(text.slice(cursor, end))
    cursor = end
  }
  if (cursor < text.length) sentences.push(text.slice(cursor))
  return sentences.map((sentence) => sentence.trim()).filter((sentence) => sentence.length > 0)
}
