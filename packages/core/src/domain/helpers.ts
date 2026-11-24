import { parseChunks, splitLineUnits, splitParagraphUnits } from '../text-split.js'
import type { DomainTreeOptions, WordSpan } from './types.js'

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

export function normalizeBlock(text: string): string {
  return normalizeNewlines(text).trim()
}

function nonEmptyBlocks(parts: string[]): string[] {
  return parts.map((part) => normalizeNewlines(part).trim()).filter((part) => part.length > 0)
}

export function defaultSplitChunks(text: string, separator: string): string[] {
  return parseChunks(normalizeNewlines(text), separator)
}

export function defaultSplitParagraphs(text: string): string[] {
  return splitParagraphUnits(normalizeNewlines(text))
}

export function defaultSplitLines(text: string): string[] {
  return splitLineUnits(text)
}

export function lineTexts(input: string | string[]): string[] {
  const parts = Array.isArray(input) ? input : [input]
  return nonEmptyBlocks(parts.flatMap((part) => normalizeNewlines(part).split('\n')))
}

export function normalizeLineText(text: string): string {
  return normalizeNewlines(text)
    .split('\n')
    .map((line) => line.trim())
    .join(' ')
}

export function wordSpans(text: string): WordSpan[] {
  const spans: WordSpan[] = []
  for (const match of text.matchAll(/\S+/g)) {
    const start = match.index ?? 0
    spans.push({ word: match[0], start, end: start + match[0].length })
  }
  return spans
}

export function serializeParagraphs(paragraphs: { text: string }[]): string {
  return paragraphs
    .map((paragraph) => paragraph.text)
    .filter((text) => text.length > 0)
    .join('\n\n')
}

export function serializeChunks(chunks: { text: string }[], separator: string): string {
  return chunks
    .map((chunk) => chunk.text)
    .filter((text) => text.length > 0)
    .join(`\n\n${separator}\n\n`)
}

/** Non-enumerable field, so class instances keep the plain wire shape. */
export function defineHidden<T extends object>(target: T, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: false,
    writable: true,
    configurable: true,
  })
}

/** Own, enumerable `text` accessor so the payload stays in the plain wire shape. */
export function defineTextAccessor(
  target: object,
  read: () => string,
  write: (value: string) => void,
): void {
  Object.defineProperty(target, 'text', {
    enumerable: true,
    configurable: true,
    get: read,
    set: write,
  })
}

export function mergeOptions(target: DomainTreeOptions, opts: DomainTreeOptions): void {
  if (opts.separator !== undefined) target.separator = opts.separator
  if (opts.splitChunks !== undefined) target.splitChunks = opts.splitChunks
  if (opts.splitParagraphs !== undefined) target.splitParagraphs = opts.splitParagraphs
  if (opts.splitLines !== undefined) target.splitLines = opts.splitLines
  if (opts.splitWords !== undefined) target.splitWords = opts.splitWords
  if (opts.tokenize !== undefined) target.tokenize = opts.tokenize
}

/** First `# ` heading of a markdown text, or `undefined` when absent. */
export function readHeading(
  text: string,
): { title: string; contentStart: number } | undefined {
  const lines = normalizeNewlines(text).split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (/^\s{0,3}#\s+/.test(line)) {
      return { title: line.trim().replace(/^#\s+/, '').trim(), contentStart: i + 1 }
    }
    if (line.trim() !== '') return undefined
  }
  return undefined
}
