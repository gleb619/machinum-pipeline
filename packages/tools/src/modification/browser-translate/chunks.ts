import { MAX_CHUNK_CHARS } from './constants.js'
import type { TranslationChunk } from './types.js'

// Splitting text into translation chunks while preserving every whitespace character.

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function safeJsonForScript(value: unknown): string {
  return (JSON.stringify(value) ?? '[]')
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

function coreLength(raw: string): number {
  return raw.trim().length
}

function splitRawAtBoundaries(text: string): string[] {
  const tokens = text.match(/\s+|\S+/g)
  if (!tokens) return []

  const atoms: string[] = []
  let raw = ''
  for (const token of tokens) {
    raw += token
    if (!/^\s+$/.test(token) || !raw.trim()) continue
    const paragraphBreak = /\n[ \t]*\n/.test(token)
    const sentenceBreak = /[.!?。！？…]["'”’)\]]?$/.test(raw.trim())
    if (paragraphBreak || sentenceBreak) {
      atoms.push(raw)
      raw = ''
    }
  }

  if (raw) {
    if (raw.trim()) atoms.push(raw)
    else if (atoms.length > 0) atoms[atoms.length - 1] += raw
  }
  return atoms
}

function splitRawByMax(raw: string, maxChars: number): string[] {
  if (!raw.trim()) return []
  if (coreLength(raw) <= maxChars) return [raw]

  const tokens = raw.match(/\s+|\S+/g) ?? []
  const pieces: string[] = []
  let current = ''

  for (const token of tokens) {
    if (token.length > maxChars) {
      let prefix = current
      if (coreLength(prefix) > 0) {
        pieces.push(prefix)
        prefix = ''
      }
      current = ''

      let rest = token
      while (rest.length > 0) {
        const available = maxChars - coreLength(prefix)
        const take = Math.max(1, Math.min(rest.length, available))
        const piece = prefix + rest.slice(0, take)
        pieces.push(piece)
        prefix = ''
        rest = rest.slice(take)
      }
      continue
    }

    const candidate = current + token
    if (current && coreLength(candidate) > maxChars) {
      if (current.trim()) pieces.push(current)
      current = token
    } else {
      current = candidate
    }
  }

  if (current) {
    if (current.trim()) pieces.push(current)
    else if (pieces.length > 0) pieces[pieces.length - 1] += current
  }
  return pieces
}

function toTranslationChunk(raw: string): TranslationChunk {
  const leading = raw.match(/^\s*/)?.[0] ?? ''
  const trailing = raw.match(/\s*$/)?.[0] ?? ''
  const end = Math.max(leading.length, raw.length - trailing.length)
  return {
    leading,
    text: raw.slice(leading.length, end),
    trailing,
  }
}

/**
 * Split text into translation chunks while preserving every whitespace character.
 * Each chunk's `text` is translated; `leading`/`trailing` are re-added verbatim.
 */
export function splitTranslationChunks(
  text: string,
  maxChars = MAX_CHUNK_CHARS,
): TranslationChunk[] {
  if (!text.trim() || maxChars < 1) return []

  const pieces: string[] = []
  for (const atom of splitRawAtBoundaries(text)) {
    pieces.push(...splitRawByMax(atom, maxChars))
  }

  const grouped: string[] = []
  let current = ''
  for (const piece of pieces) {
    const candidate = current + piece
    if (current && coreLength(candidate) > maxChars) {
      grouped.push(current)
      current = piece
    } else {
      current = candidate
    }
  }
  if (current) grouped.push(current)

  const chunks: TranslationChunk[] = []
  for (const raw of grouped) {
    const chunk = toTranslationChunk(raw)
    if (chunk.text) chunks.push(chunk)
    else if (chunks.length > 0) {
      const last = chunks[chunks.length - 1]
      if (last) last.trailing += raw
    }
  }
  return chunks
}
