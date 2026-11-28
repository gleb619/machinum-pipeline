import type { ReportedTerm } from '@mt/core'
import type { ChapterDoc } from './chapter-doc.js'
import type { ChapterDocWarning } from './schema-doc.js'

/**
 * YAML frontmatter serialization of a {@link ChapterDoc} — the text half of `chapter-doc`,
 * kept apart so `chapter-doc.ts` stays about the document model and its stage chains.
 * Pure: no tree, no remark, no I/O.
 *
 * Frontmatter is written as raw YAML (never fed to remark, which mangles it). Known keys
 * (`number`, `series`, `warnings`, `terms`) come first; extra `meta` keys follow alphabetically.
 */

function yamlEscapeString(value: string): string {
  if (
    value.includes('\n') ||
    value.includes('"') ||
    value.includes(':') ||
    value.includes("'") ||
    value.startsWith(' ') ||
    value.endsWith(' ') ||
    /^[\-\?\:\,\[\]\{\}\#\&\*\!\|\>\'\"\%\@\`\s]/.test(value) ||
    /[\#\,\[\]\{\}\&\*\!\|\>\'\"\%\@\`]$/.test(value)
  ) {
    return JSON.stringify(value)
  }
  return value
}

function formatScalar(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (typeof value === 'string') return yamlEscapeString(value)
  // YAML cannot represent functions/symbols/bigint natively — JSON-stringify, never drop.
  return JSON.stringify(value)
}

/** Serialize a YAML value as lines under `key` at the given indent. Nested object keys are sorted. */
function formatYamlEntry(key: string, value: unknown, indent: number): string[] {
  const pad = ' '.repeat(indent)

  if (value === undefined) return []

  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string'
  ) {
    return [`${pad}${key}: ${formatScalar(value)}`]
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return [`${pad}${key}: []`]
    const lines = [`${pad}${key}:`]
    for (const item of value) {
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>
        const keys = Object.keys(obj).sort()
        if (keys.length === 0) {
          lines.push(`${pad}  - {}`)
          continue
        }
        let first = true
        for (const k of keys) {
          const sub = formatYamlEntry(k, obj[k], indent + 4)
          if (sub.length === 0) continue
          if (first) {
            const [head, ...rest] = sub
            lines.push(`${pad}  - ${head?.trimStart() ?? ''}`)
            lines.push(...rest)
            first = false
          } else {
            lines.push(...sub)
          }
        }
      } else if (Array.isArray(item)) {
        lines.push(`${pad}  - ${JSON.stringify(item)}`)
      } else {
        lines.push(`${pad}  - ${formatScalar(item)}`)
      }
    }
    return lines
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj).sort()
    if (keys.length === 0) return [`${pad}${key}: {}`]
    const lines = [`${pad}${key}:`]
    for (const k of keys) {
      lines.push(...formatYamlEntry(k, obj[k], indent + 2))
    }
    return lines
  }

  return [`${pad}${key}: ${JSON.stringify(value)}`]
}

function serializeWarnings(warnings: ChapterDocWarning[]): string[] {
  const fields: string[] = ['warnings:']
  for (const w of warnings) {
    fields.push(`  - id: ${typeof w.id === 'string' ? yamlEscapeString(w.id) : w.id}`)
    fields.push(`    text: ${yamlEscapeString(w.text)}`)
  }
  return fields
}

/**
 * The `terms:` frontmatter lines of a chapter's reported terms. An empty report writes nothing:
 * a chapter without terms keeps exactly the markdown it had before this key existed.
 * `readChapterDoc` is the inverse ({@link toReportedTerms} normalizes what it reads back).
 */
export function serializeTerms(terms: readonly ReportedTerm[]): string[] {
  return terms.length === 0 ? [] : formatYamlEntry('terms', terms, 0)
}

/** Frontmatter lines as a `---` fenced block; `''` when there is nothing to write. */
function fence(fields: string[]): string {
  return fields.length === 0 ? '' : ['---', ...fields, '---'].join('\n')
}

/**
 * The fenced `terms:` frontmatter block of a reported-terms list, or `''` when it is empty. Lets a
 * writer that has no {@link ChapterDoc} yet (the translate stage emits plain chapter markdown)
 * persist the report in the same shape `readChapterDoc` reads back.
 */
export function termsFrontmatter(terms: readonly ReportedTerm[]): string {
  return fence(serializeTerms(terms))
}

/** The `---` fenced frontmatter block of a doc, or `''` when there is nothing to write. */
export function serializeFrontmatter(doc: ChapterDoc): string {
  const fields: string[] = []

  if (doc.number !== undefined) {
    fields.push(`number: ${doc.number}`)
  }

  if (doc.series !== undefined && doc.series !== '') {
    fields.push(`series: ${yamlEscapeString(doc.series)}`)
  }

  if (doc.warnings.length > 0) {
    fields.push(...serializeWarnings(doc.warnings))
  }

  // `terms` is a known key, so it is written from the chapter itself; an explicit `meta.terms`
  // below still wins (same precedence as number/series/warnings).
  if (doc.meta?.terms === undefined) {
    fields.push(...serializeTerms(doc.chapter.terms))
  }

  // Extra keys alphabetically — insertion order must never leak into output.
  if (doc.meta) {
    for (const key of Object.keys(doc.meta).sort()) {
      if (key === 'number' || key === 'series' || key === 'warnings') continue
      fields.push(...formatYamlEntry(key, doc.meta[key], 0))
    }
  }

  return fence(fields)
}
