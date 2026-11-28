import { defineStage } from '@mt/core'
import type { Stage, ToolContext } from '@mt/core'
import { readChapterDoc } from '../modification/chapter-doc.js'

// ---------------------------------------------------------------------------
// Structural markdown checks, one named stage each (T227): metrics time every
// check and a failing check is attributed by stage name.
// ---------------------------------------------------------------------------

/**
 * Check 1: At least one H1 heading (line starting with "# ").
 */
function checkH1(text: string): string | null {
  if (!/^# /m.test(text)) {
    return 'Missing H1 heading — chapter must start with a level-1 heading (# Title)'
  }
  return null
}

/**
 * Check 2: No heading level skips.
 * Each heading can increase depth by at most 1 level.
 */
function checkHeadingSkips(text: string): string[] {
  const errors: string[] = []
  const lines = text.split('\n')
  let inCodeBlock = false
  let prevLevel = 0

  for (const line of lines) {
    if (/^```/.test(line)) {
      inCodeBlock = !inCodeBlock
      continue
    }
    if (inCodeBlock) continue

    const match = line.match(/^(#{1,6})\s/)
    if (!match) continue

    const level = (match[1] as string).length

    if (prevLevel > 0 && level > prevLevel && level > prevLevel + 1) {
      errors.push(
        `Heading level skip: H${prevLevel} → H${level} on line "${line.trim()}" — levels must be sequential`,
      )
    }
    prevLevel = level
  }

  return errors
}

/**
 * Check 3: Fenced code blocks should have a language tag.
 */
function checkCodeBlockLanguages(text: string): string[] {
  const errors: string[] = []
  const lines = text.split('\n')

  let inBlock = false
  let blockStartLine = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string
    const fenceMatch = line.match(/^```(\S*)/)

    if (fenceMatch) {
      if (!inBlock) {
        inBlock = true
        blockStartLine = i + 1
        const lang = (fenceMatch[1] as string).trim()
        if (!lang) {
          errors.push(`Code block at line ${blockStartLine} is missing a language tag`)
        }
      } else {
        inBlock = false
      }
    }
  }

  if (inBlock) {
    errors.push(`Unclosed code block starting at line ${blockStartLine}`)
  }

  return errors
}

/**
 * Check 4: No broken markdown link references.
 * - [text][]  (empty reference — always broken)
 * - [text][ref] where [ref] is never defined with [ref]: url
 */
function checkBrokenLinks(text: string): string[] {
  const errors: string[] = []

  const emptyRefPattern = /\[([^\]]+)\]\[\]/g
  let match = emptyRefPattern.exec(text)
  while (match !== null) {
    errors.push(`Broken link reference: "[${match[1]}]" has an empty target`)
    match = emptyRefPattern.exec(text)
  }

  const refLinkPattern = /\[([^\]]+)\]\[([^\]]+)\]/g
  const refLinks: Array<{ text: string; ref: string }> = []
  let refLinkMatch: RegExpExecArray | null = refLinkPattern.exec(text)
  while (refLinkMatch !== null) {
    const ref = refLinkMatch[2] as string
    if (ref && !ref.startsWith('!')) {
      refLinks.push({ text: refLinkMatch[1] as string, ref })
    }
    refLinkMatch = refLinkPattern.exec(text)
  }

  const defPattern = /^\[([^\]]+)\]:\s*\S/gm
  const definedRefs = new Set<string>()
  let defMatch: RegExpExecArray | null = defPattern.exec(text)
  while (defMatch !== null) {
    definedRefs.add((defMatch[1] as string).toLowerCase())
    defMatch = defPattern.exec(text)
  }

  for (const link of refLinks) {
    if (!definedRefs.has(link.ref.toLowerCase())) {
      errors.push(
        `Broken link reference: "[${link.text}][${link.ref}]" — reference "[${link.ref}]" is not defined`,
      )
    }
  }

  return errors
}

/** Paragraphs shorter than this repeat naturally (dialogue beats, scene breaks). */
const DUPLICATE_MIN_CHARS = 40
/** Duplicate findings stay readable in logs and reports. */
const DUPLICATE_PREVIEW_CHARS = 60

/** Lowercase, strip punctuation/whitespace so a reflowed copy still matches. */
function normalizeParagraph(paragraph: string): string {
  return paragraph
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function previewParagraph(paragraph: string): string {
  const compact = paragraph.replace(/\s+/g, ' ').trim()
  return compact.length <= DUPLICATE_PREVIEW_CHARS
    ? compact
    : `${compact.slice(0, DUPLICATE_PREVIEW_CHARS)}…`
}

/**
 * Check 5: No paragraph repeated inside the chapter. Catches copy/paste and model repetition
 * loops; each distinct repeated paragraph is reported once.
 */
function checkDuplicateParagraphs(text: string): string[] {
  const seen = new Set<string>()
  const reported = new Set<string>()
  const errors: string[] = []

  for (const paragraph of text.split(/\r?\n\s*\r?\n/)) {
    const normalized = normalizeParagraph(paragraph)
    if (normalized.length < DUPLICATE_MIN_CHARS) continue
    if (!seen.has(normalized)) {
      seen.add(normalized)
      continue
    }
    if (reported.has(normalized)) continue
    reported.add(normalized)
    errors.push(`Duplicate paragraph: "${previewParagraph(paragraph)}"`)
  }

  return errors
}

/** Findings accumulated by the structural check stages. */
interface ChapterChecks {
  text: string
  errors: string[]
}

export interface ChapterReport {
  valid: boolean
  errors: string[]
}

function found(run: ChapterChecks, ...extra: string[]): ChapterChecks {
  return extra.length === 0 ? run : { text: run.text, errors: [...run.errors, ...extra] }
}

/** Chapter load: a malformed chapter document is a finding, never a thrown error. */
const frontmatterStage = defineStage('frontmatter', (text: string): ChapterChecks => {
  try {
    readChapterDoc(text)
    return { text, errors: [] }
  } catch (err: unknown) {
    return { text, errors: [err instanceof Error ? err.message : String(err)] }
  }
})
const h1Stage = defineStage('h1', (run: ChapterChecks): ChapterChecks => {
  const error = checkH1(run.text)
  return error === null ? run : found(run, error)
})
const headingsStage = defineStage(
  'headings',
  (run: ChapterChecks): ChapterChecks => found(run, ...checkHeadingSkips(run.text)),
)
const codeBlocksStage = defineStage(
  'code-blocks',
  (run: ChapterChecks): ChapterChecks => found(run, ...checkCodeBlockLanguages(run.text)),
)
const linksStage = defineStage(
  'links',
  (run: ChapterChecks): ChapterChecks => found(run, ...checkBrokenLinks(run.text)),
)
const duplicatesStage = defineStage(
  'duplicates',
  (run: ChapterChecks): ChapterChecks => found(run, ...checkDuplicateParagraphs(run.text)),
)
const reportStage = defineStage(
  'report',
  (run: ChapterChecks): ChapterReport => ({
    valid: run.errors.length === 0,
    errors: run.errors,
  }),
)

/** The structural chain: chapter load, five markdown checks, report assembly. */
export const structureStages: Stage<never, unknown, ToolContext>[] = [
  frontmatterStage,
  h1Stage,
  headingsStage,
  codeBlocksStage,
  linksStage,
  duplicatesStage,
  reportStage,
]
