import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ToolContext, createExchange, defineStage, getVariable, itemOf } from '@mt/core'
import { spellCheckDocument } from 'cspell-lib'
import { countTextTokens } from '../normalization/token-counter.js'
import { chapterValidator, forbiddenCharDetector, typoFinder } from './chapter-validator.js'
import { runToolStages } from './stage-chain.js'

// ---------------------------------------------------------------------------
// Offline chapter signals (T227 split from chapter-quality.ts): the proper-noun
// corpus and the per-signal measurements, each measurement one named stage.
// ---------------------------------------------------------------------------

/** Thresholds of the gate. Percent values are 0..100, ratios are tokens per word. */
export const THRESHOLDS = {
  typosPer1k: 5,
  foreignPct: 0.5,
  quotePct: 2,
  tokPerWordMin: 1.1,
  tokPerWordMax: 2,
  passRate: 0.9,
} as const

export interface QualityThresholds {
  typosPer1k: number
  foreignPct: number
  quotePct: number
  tokPerWordMin: number
  tokPerWordMax: number
  passRate: number
}

/** A failed signal, in canonical order (stable output and stable `reasons[]`). */
export type QualityReason =
  | 'typos'
  | 'forbidden'
  | 'structure'
  | 'leaks'
  | 'foreign'
  | 'quotes'
  | 'tokens'

const REASON_ORDER: readonly QualityReason[] = [
  'typos',
  'forbidden',
  'structure',
  'leaks',
  'foreign',
  'quotes',
  'tokens',
]

export interface ChapterSignals {
  per1kTypos: number
  forbidden: number
  structure: number
  leaks: number
  foreignPct: number
  quotePct: number
  tokPerWord: number
  pass: boolean
  reasons: QualityReason[]
}

export interface ChapterQuality extends ChapterSignals {
  n: number
  /** Body words measured by phase 01 (optional for callers that only measure signals). */
  words?: number
  /** Body characters (markdown minus the H1) measured by phase 01. */
  bodyChars?: number
  /** `bodyChars / book mean`, recorded by phase 01 for reference. */
  ratioToMean?: number
}

/** Round to two decimals so a rerun serializes byte-identically. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function wordsOf(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

/** Chapter body = the markdown with the leading `# ` H1 line removed. */
export function chapterBody(markdown: string): string {
  return markdown.replace(/^#[ \t]+[^\r\n]*(?:\r?\n|$)/, '')
}

/**
 * The validators below ignore their context (pure string checks). A standalone call may omit
 * it; a pipeline call always passes the real `ToolContext`.
 */
function contextOf(ctx?: ToolContext): ToolContext {
  return ctx ?? ({} as ToolContext)
}

// ---------------------------------------------------------------------------
// Proper nouns
// ---------------------------------------------------------------------------

/**
 * Lower-case name surface plus its possessive base and capitalised tokens. A proper noun is not
 * a typo; tokens are only added from the name itself (`Kestrel Point` -> `kestrel`, `point`).
 */
function addName(target: Set<string>, name: string): void {
  const surface = name.trim().toLowerCase()
  if (surface === '') return
  target.add(surface)
  target.add(surface.replace(/['’]s$/, ''))
  for (const token of name.trim().split(/\s+/)) {
    if (token.length < 3) continue
    if (!/^\p{Lu}/u.test(token)) continue
    target.add(token.toLowerCase())
  }
}

export interface ProperNounSources {
  entities?: string
  glossary?: string
  names?: string
}

/** Canonical proper-noun corpus files under a chapter directory. */
export function properNounSourcesOf(chaptersDir: string): ProperNounSources {
  return {
    entities: join(chaptersDir, 'schema', 'entities.json'),
    glossary: join(chaptersDir, 'glossary.json'),
    names: join(chaptersDir, 'names.json'),
  }
}

function readJson(path: string | undefined): unknown {
  if (!path || !existsSync(path)) return undefined
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as unknown
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Every proper noun the corpus knows about: NER entities, glossary terms and editorial names.
 * The caller passes the file paths; which files form the corpus is project policy.
 */
export function collectProperNouns(sources: ProperNounSources = {}): Set<string> {
  const names = new Set<string>()

  const entities = readJson(sources.entities)
  if (isRecord(entities) && Array.isArray(entities.entities)) {
    for (const entity of entities.entities) {
      if (!isRecord(entity)) continue
      if (typeof entity.name === 'string') addName(names, entity.name)
      if (Array.isArray(entity.aliases)) {
        for (const alias of entity.aliases) if (typeof alias === 'string') addName(names, alias)
      }
    }
  }

  const glossary = readJson(sources.glossary)
  if (isRecord(glossary) && Array.isArray(glossary.terms)) {
    for (const term of glossary.terms) {
      if (!isRecord(term)) continue
      if (typeof term.term === 'string') addName(names, term.term)
      if (Array.isArray(term.aliases)) {
        for (const alias of term.aliases) if (typeof alias === 'string') addName(names, alias)
      }
    }
  }

  const editorial = readJson(sources.names)
  if (isRecord(editorial)) {
    for (const group of Object.values(editorial)) {
      if (!isRecord(group)) continue
      for (const name of Object.keys(group)) addName(names, name)
    }
  }

  return names
}

export function isProperNoun(word: string, names: ReadonlySet<string>): boolean {
  const surface = word
    .toLowerCase()
    .replace(/['’]s$/, '')
    .replace(/^[^\p{L}]+|[^\p{L}']+$/gu, '')
  return surface !== '' && names.has(surface)
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

interface CspellIssue {
  text?: string
  suggestions?: string[]
  issueType?: number
}

/**
 * `typoFinder` filters on `issueType === 0`, but cspell-lib 8.19 only sets `issueType` on
 * directive issues, so the tool can return no issues here. The fallback calls the same engine
 * (`cspell-lib` is a direct dependency) and applies the identical "spelling issue with a
 * suggestion" rule, so the signal still measures the real text.
 */
async function spellCheck(text: string): Promise<string[]> {
  const result = await spellCheckDocument(
    { uri: 'input.txt', text, languageId: 'plaintext', locale: 'en' },
    { generateSuggestions: true },
    { suggestionsTimeout: 2000 },
  )
  const issues = result.issues as CspellIssue[]
  return issues
    .filter(
      (issue) =>
        issue.text &&
        issue.suggestions?.length &&
        (issue.issueType === undefined || issue.issueType === 0),
    )
    .map((issue) => issue.text as string)
}

/** Typo issues as plain words: the tool first, the same engine when the tool reports none. */
export async function findTypos(text: string, ctx?: ToolContext): Promise<string[]> {
  const result = await typoFinder.invoke(createExchange({ text }), contextOf(ctx))
  if (itemOf(result).issues.length > 0) {
    return itemOf(result)
      .issues.map((issue) => /`([^`]+)`/.exec(issue.text)?.[1])
      .filter((word): word is string => typeof word === 'string')
  }
  return spellCheck(text)
}

const LEAK_LINE = /^(?:TL;DR|Translator'?s? note|Source:|https?:\/\/)/i
const LEAK_TAG = /<[a-z]+>/
const LEAK_CITATION = /\[\d+\]/

/** Lines carrying metadata, translator notes, URLs or HTML-ish markup. */
export function leakLines(text: string): number {
  return text.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim()
    return LEAK_LINE.test(trimmed) || LEAK_TAG.test(line) || LEAK_CITATION.test(line)
  }).length
}

/** Non-Latin letters / all letters, in percent (0 when the text has no letters). */
export function foreignScriptPct(text: string): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (letters === 0) return 0
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0
  return ((letters - latin) / letters) * 100
}

/**
 * A paragraph is flawed when its curly quotes do not pair, its straight quotes are odd, or a
 * line starts with a lone closing quote (a broken dialogue continuation).
 */
export function flawedQuoteParagraph(paragraph: string): boolean {
  if ((paragraph.match(/“/g)?.length ?? 0) !== (paragraph.match(/”/g)?.length ?? 0)) return true
  if ((paragraph.match(/"/g)?.length ?? 0) % 2 === 1) return true
  return paragraph.split(/\r?\n/).some((line) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('”')) return true
    return trimmed.startsWith('"') && (trimmed.match(/"/g)?.length ?? 0) === 1
  })
}

/** Share of flawed paragraphs, in percent. */
export function quotePct(text: string): number {
  const paragraphs = text
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  if (paragraphs.length === 0) return 0
  const flawed = paragraphs.filter(flawedQuoteParagraph).length
  return (flawed / paragraphs.length) * 100
}

async function structureErrors(text: string, ctx?: ToolContext): Promise<number> {
  const out = await chapterValidator.invoke(createExchange(text), contextOf(ctx))
  if (getVariable<boolean>(out, 'valid') !== false) return 0
  return getVariable<string[]>(out, 'errors')?.length ?? 1
}

export function reasonsOf(
  signals: ChapterSignals,
  thresholds: QualityThresholds = THRESHOLDS,
): QualityReason[] {
  const reasons: QualityReason[] = []
  if (signals.per1kTypos > thresholds.typosPer1k) reasons.push('typos')
  if (signals.forbidden > 0) reasons.push('forbidden')
  if (signals.structure > 0) reasons.push('structure')
  if (signals.leaks > 0) reasons.push('leaks')
  if (signals.foreignPct > thresholds.foreignPct) reasons.push('foreign')
  if (signals.quotePct > thresholds.quotePct) reasons.push('quotes')
  if (
    signals.tokPerWord < thresholds.tokPerWordMin ||
    signals.tokPerWord > thresholds.tokPerWordMax
  ) {
    reasons.push('tokens')
  }
  return reasons.sort((left, right) => REASON_ORDER.indexOf(left) - REASON_ORDER.indexOf(right))
}

// ---------------------------------------------------------------------------
// Signal stages: one measurement per stage, so the run's metrics show which
// check was slow and a failing check names itself.
// ---------------------------------------------------------------------------

interface SignalSeed {
  text: string
  names: ReadonlySet<string>
  /** Phase 01 measures the book-only signals; the proper-noun typo pass runs in phase 03. */
  skipTypos?: boolean
}

interface SignalBody extends SignalSeed {
  body: string
  words: number
}

interface SignalTypos extends SignalBody {
  per1kTypos: number
}

interface SignalForbidden extends SignalTypos {
  forbidden: number
}

interface SignalStructure extends SignalForbidden {
  structure: number
}

interface SignalLeaks extends SignalStructure {
  leaks: number
}

interface SignalForeign extends SignalLeaks {
  foreignPct: number
}

interface SignalQuotes extends SignalForeign {
  quotePct: number
}

/** All measurements taken, still unrounded. */
interface SignalRaw extends SignalQuotes {
  tokPerWord: number
}

const bodyStage = defineStage('body', (seed: SignalSeed): SignalBody => {
  const body = chapterBody(seed.text)
  return { ...seed, body, words: wordsOf(body) }
})
const typosStage = defineStage(
  'typos',
  async (run: SignalBody, ctx: ToolContext): Promise<SignalTypos> => {
    if (run.skipTypos) return { ...run, per1kTypos: 0 }
    const typoWords = (await findTypos(run.text, ctx)).filter(
      (word) => !isProperNoun(word, run.names),
    )
    return { ...run, per1kTypos: run.words > 0 ? (typoWords.length / run.words) * 1000 : 0 }
  },
)
const forbiddenStage = defineStage(
  'forbidden',
  async (run: SignalTypos, ctx: ToolContext): Promise<SignalForbidden> => {
    const out = await forbiddenCharDetector.invoke(createExchange(run.text), ctx)
    return { ...run, forbidden: getVariable<unknown[]>(out, 'forbidden')?.length ?? 0 }
  },
)
const structureStage = defineStage(
  'structure',
  async (run: SignalForbidden, ctx: ToolContext): Promise<SignalStructure> => ({
    ...run,
    structure: await structureErrors(run.text, ctx),
  }),
)
const leaksStage = defineStage(
  'leaks',
  (run: SignalStructure): SignalLeaks => ({ ...run, leaks: leakLines(run.text) }),
)
const foreignStage = defineStage(
  'foreign',
  (run: SignalLeaks): SignalForeign => ({ ...run, foreignPct: foreignScriptPct(run.text) }),
)
const quotesStage = defineStage(
  'quotes',
  (run: SignalForeign): SignalQuotes => ({ ...run, quotePct: quotePct(run.text) }),
)
const tokensStage = defineStage(
  'tokens',
  (run: SignalQuotes): SignalRaw => ({
    ...run,
    tokPerWord: run.words > 0 ? countTextTokens(run.body) / run.words : 0,
  }),
)
const signalsReportStage = defineStage('report', (run: SignalRaw): ChapterSignals => {
  const signals = {
    per1kTypos: round2(run.per1kTypos),
    forbidden: run.forbidden,
    structure: run.structure,
    leaks: run.leaks,
    foreignPct: round2(run.foreignPct),
    quotePct: round2(run.quotePct),
    tokPerWord: round2(run.tokPerWord),
  }
  const reasons = reasonsOf({ ...signals, pass: false, reasons: [] })
  return { ...signals, pass: reasons.length === 0, reasons }
})

/** One offline pass of signals for one chapter on the English source. */
export async function analyzeChapter(
  text: string,
  names: ReadonlySet<string> = new Set<string>(),
  ctx?: ToolContext,
  options: { typos?: boolean } = {},
): Promise<ChapterSignals> {
  return runToolStages<SignalSeed, ChapterSignals>(
    { ctx: contextOf(ctx), toolName: 'chapter-quality' },
    'chapter-quality',
    { text, names, skipTypos: options.typos === false },
    bodyStage,
    typosStage,
    forbiddenStage,
    structureStage,
    leaksStage,
    foreignStage,
    quotesStage,
    tokensStage,
    signalsReportStage,
  )
}
