import {
  category,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import matter from 'gray-matter'

/**
 * Chapter `quality:` frontmatter block: the field shape, its canonical order, and the two
 * helpers that read and merge it. The quality stages no longer write chapters; this module
 * keeps the optional frontmatter copy for callers that ask for one.
 */

/**
 * Per-chapter quality fields persisted in a chapter's `quality:` frontmatter block. They are
 * the signal set plus the length measurements phase 01 can derive from the book alone.
 */
export interface ChapterQualityFields {
  words?: number
  bodyChars?: number
  ratioToMean?: number
  per1kTypos?: number
  forbidden?: number
  structure?: number
  leaks?: number
  foreignPct?: number
  quotePct?: number
  tokPerWord?: number
}

/** Canonical key order of the `quality:` block (deterministic output). */
// constants-allow: typed with a module-local type
export const QUALITY_FIELD_ORDER: readonly (keyof ChapterQualityFields)[] = [
  'bodyChars',
  'forbidden',
  'foreignPct',
  'leaks',
  'per1kTypos',
  'quotePct',
  'ratioToMean',
  'structure',
  'tokPerWord',
  'words',
]

/** Frontmatter key carrying {@link ChapterQualityFields}. */
export const QUALITY_FRONTMATTER_KEY = 'quality'

/** Variable carrying one chapter's measured row between the quality glue stages. */
export const VAR_CHAPTER_QUALITY = 'chapterQuality'

export function finiteFields(value: unknown): ChapterQualityFields | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const fields: ChapterQualityFields = {}
  for (const key of QUALITY_FIELD_ORDER) {
    const item = record[key]
    if (typeof item === 'number' && Number.isFinite(item)) fields[key] = item
  }
  return Object.keys(fields).length > 0 ? fields : undefined
}

/** Read the `quality:` frontmatter block; `undefined` when absent or empty. */
export function readChapterQualityFields(markdown: string): ChapterQualityFields | undefined {
  try {
    const { data } = matter(markdown)
    return finiteFields((data as Record<string, unknown>)[QUALITY_FRONTMATTER_KEY])
  } catch {
    return undefined
  }
}

function qualityBlockLines(fields: ChapterQualityFields): string[] {
  const lines = [`${QUALITY_FRONTMATTER_KEY}:`]
  for (const key of QUALITY_FIELD_ORDER) {
    const value = fields[key]
    if (typeof value === 'number' && Number.isFinite(value)) lines.push(`  ${key}: ${value}`)
  }
  return lines
}

/** Drop a top-level YAML key and its indented block, keeping every other line verbatim. */
function withoutTopLevelKey(lines: string[], key: string): string[] {
  const out: string[] = []
  const keyRe = new RegExp(`^${key}[ \t]*:`)
  let skipping = false
  for (const line of lines) {
    if (skipping) {
      if (/^\S/.test(line)) skipping = false
      else continue
    }
    if (keyRe.test(line)) {
      skipping = true
      continue
    }
    out.push(line)
  }
  return out
}

/**
 * Merge {@link ChapterQualityFields} into the chapter's `quality:` frontmatter block. The body
 * and every other frontmatter key stay byte-for-byte; a chapter without frontmatter gets a new
 * block. Deterministic: the same fields always serialize identically.
 */
export function writeChapterQualityFields(markdown: string, fields: ChapterQualityFields): string {
  const merged: ChapterQualityFields = { ...(readChapterQualityFields(markdown) ?? {}), ...fields }
  const block = qualityBlockLines(merged)
  if (block.length === 1) return markdown
  const match = /^(?:﻿)?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown)
  if (match === null) return `---\n${block.join('\n')}\n---\n\n${markdown}`

  const inner = withoutTopLevelKey((match[1] ?? '').split(/\r?\n/), QUALITY_FRONTMATTER_KEY)
  while (inner.length > 0 && (inner.at(-1) ?? '').trim() === '') inner.pop()
  const nextInner = [...inner, ...block].join('\n')
  const openEnd = match[0].indexOf('\n') + 1
  const close = /\n---[ \t]*(?:\r?\n|$)$/.exec(match[0])
  const closeStart = close?.index ?? match[0].length - 3
  const prefix = match[0].slice(0, openEnd)
  const suffix = match[0].slice(closeStart)
  return `${prefix}${nextInner}${suffix}${markdown.slice(match[0].length)}`
}

/** Keep only the finite numeric fields of a row, in canonical order. */
export function fieldsOfRow(row: ChapterQualityFields): ChapterQualityFields {
  return finiteFields(row) ?? {}
}

/** Merges the measured row into the chapter's `quality:` frontmatter and returns the markdown. */
export const writeChapterQualityFrontmatter = defineTool<string, string>({
  name: 'write-chapter-quality-frontmatter',
  version: '1.0.0',
  description:
    'Merges the measured chapter quality row into the chapter quality frontmatter block.',
  annotations: [
    tool('TL289', {
      name: 'write-chapter-quality-frontmatter',
      description: 'Persists a chapter quality row in its markdown frontmatter.',
      refs: ['UC057'],
    }),
    category(['serializer']),
  ],
  args: [
    itemArg({ type: 'string', description: 'chapter markdown to update in place' }),
    variableArg({
      name: VAR_CHAPTER_QUALITY,
      type: 'object',
      description: 'measured chapter row set by collect-chapter-quality',
    }),
  ],
  async invoke(env) {
    const row = getVariable<ChapterQualityFields & { n: number }>(env, VAR_CHAPTER_QUALITY)
    if (!row) {
      throw new Error('write-chapter-quality-frontmatter: chapterQuality variable is missing')
    }
    return withItem(env, writeChapterQualityFields(itemOf(env), fieldsOfRow(row)))
  },
})
