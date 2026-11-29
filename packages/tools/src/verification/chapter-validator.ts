import {
  category,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  metaArg,
  tool,
  useCase,
  variableArg,
} from '@mt/core'
import { getVariable, setVariable, setVariables, withItem } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { spellCheckDocument } from 'cspell-lib'
import { remark } from 'remark'
import remarkGfm from 'remark-gfm'
import { type ChapterReport, structureStages } from './chapter-structure.js'
import { runToolStages } from './stage-chain.js'

export interface ChapterDocWarning {
  id: string
  text: string
}

export interface FinderInput {
  text: string
}

export interface FinderOutput {
  text: string
  issues: ChapterDocWarning[]
}

export interface EntityNormalizerInput {
  text: string
}

export interface EntityNormalizerOutput {
  text: string
  replacements: number
}

export interface MarkdownFormatterInput {
  text: string
}

export interface MarkdownFormatterOutput {
  text: string
  fixes: number
}

// ---------------------------------------------------------------------------
// Tool 1: Forbidden Char Detector
// ---------------------------------------------------------------------------

interface ForbiddenEntry {
  char: string
  codePoint: number
  pos: number
  line: number
}

const ZERO_WIDTH_RANGES: [number, number][] = [
  [0x200b, 0x200d],
  [0xfeff, 0xfeff],
]

function isZeroWidth(codePoint: number): boolean {
  return ZERO_WIDTH_RANGES.some(([lo, hi]) => codePoint >= lo && codePoint <= hi)
}

function isForbiddenControl(codePoint: number): boolean {
  return codePoint <= 0x1f && codePoint !== 0x09 && codePoint !== 0x0a && codePoint !== 0x0d
}

export const forbiddenCharDetector = defineTool<string, string>({
  name: 'forbidden-char-detector',
  version: '1.0.0',
  description:
    'Detects zero-width characters and forbidden control characters. Reports findings in envelope metadata.',
  annotations: [
    tool('TL212', {
      name: 'forbidden-char-detector',
      description: 'Detects zero-width and forbidden control characters.',
      refs: ['UC057'],
    }),
    useCase('UC057'),
    category(['validator']),
  ],
  args: [
    itemArg({ type: 'string', description: 'markdown text to scan for forbidden characters' }),
    variableArg({
      name: 'forbidden',
      type: 'array',
      direction: 'out',
      description: 'zero-width and control character findings with offsets',
    }),
  ],
  async invoke(env: Exchange<string>, _ctx: ToolContext): Promise<Exchange<string>> {
    const text = itemOf(env)
    const lines = text.split('\n')
    const forbidden: ForbiddenEntry[] = []
    let globalPos = 0

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx] as string
      for (let col = 0; col < line.length; col++) {
        const char = line[col] as string
        const codePoint = char.codePointAt(0)
        if (codePoint === undefined) continue

        if (isZeroWidth(codePoint) || isForbiddenControl(codePoint)) {
          forbidden.push({ char, codePoint, pos: globalPos + col, line: lineIdx + 1 })
        }
      }
      globalPos += line.length + 1
    }

    return setVariable(env, 'forbidden', forbidden)
  },
})

// ---------------------------------------------------------------------------
// Tool 2: Chapter Validator — the structural checks are stages of
// `chapter-structure.ts` (`structureStages`), one per check.
// ---------------------------------------------------------------------------

export const chapterValidator = defineTool<string, string>({
  name: 'chapter-validator',
  version: '1.0.0',
  description:
    'Validates markdown structure: H1 presence, heading level skips, code block languages, link references, repeated paragraphs.',
  annotations: [
    tool('TL063', {
      name: 'chapter-validator',
      description:
        'Validates markdown structure, heading levels, code fences, links and repeated paragraphs.',
      refs: ['UC055'],
      meta: { alsoCovers: ['TL011', 'TL071'] },
    }),
    useCase('UC055'),
    category(['validator']),
  ],
  args: [
    itemArg({ type: 'string', description: 'chapter markdown to validate' }),
    variableArg({
      name: 'valid',
      type: 'boolean',
      direction: 'out',
      description: 'true when no structural error was found',
    }),
    variableArg({
      name: 'errors',
      type: 'string[]',
      direction: 'out',
      description: 'structural validation error messages',
    }),
  ],
  async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string>> {
    const report = await runToolStages<string, ChapterReport>(
      { ctx, toolName: 'chapter-validator', exchangeId: env.id },
      'chapter-validator',
      itemOf(env),
      ...structureStages,
    )
    return setVariables(env, { valid: report.valid, errors: report.errors })
  },
})

// ---------------------------------------------------------------------------
// Tool 3: Typo Finder
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Typo check stages
// ---------------------------------------------------------------------------

type CspellFindings = Awaited<ReturnType<typeof spellCheckDocument>>['issues']
type CspellFinding = CspellFindings[number]

/** Chain input: the text plus the warnings already on the envelope. */
interface TypoSeed {
  text: string
  existing: ChapterDocWarning[]
}

/** Intermediate state of the typo chain: engine findings, mapped issues, merged warnings. */
interface TypoRun {
  text: string
  findings: CspellFindings
  issues: ChapterDocWarning[]
  warnings: ChapterDocWarning[]
}

interface TypoReport {
  text: string
  issues: ChapterDocWarning[]
  warnings: ChapterDocWarning[]
}

/** One engine finding -> a typed `Typo on line N` warning; empty when it carries no suggestion. */
function toTypoWarning(finding: CspellFinding): ChapterDocWarning[] {
  if (finding.issueType !== 0 /* IssueType.spelling */) return []
  if (!finding.suggestions?.length || !finding.text) return []
  const wrong = finding.text
  const correct = finding.suggestions[0]
  if (!correct) return []
  const context = (finding as unknown as { context?: { startLine: number; startCol: number } })
    .context
  return [
    {
      id: `typo-${context?.startLine ?? 0}-${context?.startCol ?? 0}`,
      text: `Typo on line ${context?.startLine ?? '?'}: \`${wrong}\` → \`${correct}\``,
    },
  ]
}

const spellCheckStage = defineStage('spell-check', async (seed: TypoSeed): Promise<TypoRun> => {
  const document = { uri: 'input.txt', text: seed.text, languageId: 'plaintext', locale: 'en' }
  const options = { generateSuggestions: true }
  const settings = { suggestionsTimeout: 2000 }
  const checkResult = await spellCheckDocument(document, options, settings)
  return { text: seed.text, findings: checkResult.issues, issues: [], warnings: seed.existing }
})
const suggestionStage = defineStage(
  'suggestions',
  (run: TypoRun): TypoRun => ({
    ...run,
    issues: run.findings.flatMap(toTypoWarning),
  }),
)
const mergeWarningsStage = defineStage(
  'merge-warnings',
  (run: TypoRun): TypoRun => ({
    ...run,
    warnings: [...run.warnings, ...run.issues],
  }),
)
const typoReportStage = defineStage(
  'report',
  (run: TypoRun): TypoReport => ({
    text: run.text,
    issues: run.issues,
    warnings: run.warnings,
  }),
)

export const typoFinder = defineTool<FinderInput, FinderOutput>({
  name: 'typo-finder',
  version: '2.0.0',
  description: 'Detects spelling typos using cspell-lib. Reports suggestions in envelope metadata.',

  annotations: [
    tool('TL004', {
      name: 'typo-finder',
      description: 'Detects spelling typos with cspell-lib.',
      refs: ['UC057'],
    }),
    useCase('UC057'),
    category(['validator', 'extractor']),
  ],
  args: [
    itemArg({
      type: 'object',
      description: '`{ text }` markdown to spell-check; returned with `issues`',
    }),
    variableArg({
      name: 'warnings',
      type: 'array',
      description: 'existing warnings, appended with the new typo issues',
    }),
    metaArg({
      name: 'warnings',
      type: 'array',
      description: 'fallback source of existing warnings when the variable is absent',
    }),
    variableArg({
      name: 'typoWarned',
      type: 'boolean',
      direction: 'out',
      description: 'set to true once the typo check has run',
    }),
  ],
  async invoke(env: Exchange<FinderInput>, ctx: ToolContext): Promise<Exchange<FinderOutput>> {
    const existing =
      getVariable<ChapterDocWarning[]>(env, 'warnings') ??
      (env.meta?.warnings as ChapterDocWarning[] | undefined) ??
      []
    const report = await runToolStages<TypoSeed, TypoReport>(
      { ctx, toolName: 'typo-finder', exchangeId: env.id },
      'typo-finder',
      { text: itemOf(env).text, existing },
      spellCheckStage,
      suggestionStage,
      mergeWarningsStage,
      typoReportStage,
    )
    return setVariables(withItem(env, { text: report.text, issues: report.issues }), {
      typoWarned: true,
      warnings: report.warnings,
    })
  },
})

// ---------------------------------------------------------------------------
// Tool 4: Markdown Formatter
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Formatter check stages: three counters, then the remark render
// ---------------------------------------------------------------------------

interface FormatRun {
  text: string
  lines: string[]
  fixes: number
}

function listFixes(text: string): number {
  const listMatches = text.match(/^(\s*)[*+]\s/gm)
  return listMatches ? listMatches.length : 0
}

function tabFixes(lines: string[]): number {
  let count = 0
  let inFence = false
  for (const line of lines) {
    if (/^```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (!inFence && line.includes('\t')) count++
  }
  return count
}

function fenceFixes(lines: string[]): number {
  let count = 0
  for (let i = 0; i < lines.length; i++) {
    if (/^```/.test(lines[i] ?? '')) {
      if (i > 0 && lines[i - 1]?.trim() !== '') count++
      if (
        i < lines.length - 1 &&
        lines[i + 1]?.trim() !== '' &&
        !/^```/.test(lines[i + 1] as string)
      ) {
        count++
      }
    }
  }
  return count
}

const bulletStage = defineStage(
  'bullets',
  (text: string): FormatRun => ({
    text,
    lines: text.split('\n'),
    fixes: listFixes(text),
  }),
)
const tabStage = defineStage(
  'tabs',
  (run: FormatRun): FormatRun => ({
    ...run,
    fixes: run.fixes + tabFixes(run.lines),
  }),
)
const fenceStage = defineStage(
  'fences',
  (run: FormatRun): FormatRun => ({
    ...run,
    fixes: run.fixes + fenceFixes(run.lines),
  }),
)
const renderStage = defineStage('render', async (run: FormatRun): Promise<FormatRun> => {
  const processor = remark().use(remarkGfm)
  const result = await processor.process(run.text)
  return { ...run, text: String(result) }
})
const formatReportStage = defineStage(
  'report',
  (run: FormatRun): MarkdownFormatterOutput => ({
    text: run.text,
    fixes: run.fixes,
  }),
)

export const markdownFormatter = defineTool<MarkdownFormatterInput, MarkdownFormatterOutput>({
  name: 'markdown-formatter',
  version: '1.0.0',
  description:
    'Lightweight markdown formatter: fixes list bullets, tabs, and fence spacing. Uses remark.',

  annotations: [
    tool('TL217', {
      name: 'markdown-formatter',
      description: 'Normalizes list bullets, tabs and code-fence spacing in markdown.',
      refs: ['UC058'],
      meta: { alsoCovers: ['TL062'] },
    }),
    useCase('UC058'),
    category(['formatter', 'normalizer']),
  ],
  args: [
    itemArg({
      type: 'object',
      description: '`{ text }` markdown to format; returned with the fix count',
    }),
    variableArg({
      name: 'formatted',
      type: 'boolean',
      direction: 'out',
      description: 'set to true once the text has been formatted',
    }),
    variableArg({
      name: 'fixes',
      type: 'number',
      direction: 'out',
      description: 'number of formatting fixes applied',
    }),
  ],
  async invoke(
    env: Exchange<MarkdownFormatterInput>,
    ctx: ToolContext,
  ): Promise<Exchange<MarkdownFormatterOutput>> {
    const result = await runToolStages<string, MarkdownFormatterOutput>(
      { ctx, toolName: 'markdown-formatter', exchangeId: env.id },
      'markdown-formatter',
      itemOf(env).text,
      bulletStage,
      tabStage,
      fenceStage,
      renderStage,
      formatReportStage,
    )
    return setVariables(withItem(env, { text: result.text, fixes: result.fixes }), {
      formatted: true,
      fixes: result.fixes,
    })
  },
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// biome-ignore lint/correctness/noUnusedVariables: helper kept
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
