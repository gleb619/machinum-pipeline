/**
 * Scored candidates: the pure scoring core.
 *
 * Judges N candidate replies for one LLM stage and picks one. No LLM calls, no pipeline
 * wiring: hard gates first (the existing line-parity linter, empty/truncated replies,
 * leaked markup, the summary schema), then a small set of soft heuristics that stay in
 * `[0, 1]`. Every sub-score is kept on the result so a bad winner is debuggable, and
 * {@link appendCandidateReport} writes one JSONL line per call for later analysis.
 */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { MAX_UNTRANSLATED_SHARE } from '@mt/core'
import type { ChapterSource } from '../normalization/schema/doc.js'
import { validateSummary } from '../normalization/schema/summary.js'
import type { Glossary } from '../normalization/term-tagger.js'
import { stripTerms } from '../normalization/term-tagger.js'
import { type ParityIssueCode, lintLineParity } from '../verification/line-parity-linter.js'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Stage whose replies are being judged. */
export type CandidateStage = 'translate' | 'summary' | 'proofread' | 'titles'

/** One reply produced by one backend for the same prompt. */
export interface CandidateResult {
  /** Stable candidate id; part of the report and the deterministic tie-break. */
  id: string
  /** Tool or stage that produced the reply (e.g. `translate`). */
  tool: string
  /** Backend model id. */
  model: string
  content: string
  latencyMs: number
  completionTokens: number
  finishReason?: string
  /** Set when the candidate call itself failed. */
  error?: string
}

/** Why a candidate can never win. */
export type CandidateGateCode =
  | 'error'
  | 'empty'
  | 'metadata-residue'
  | 'finish-reason-length'
  | 'summary-invalid'
  | ParityIssueCode

/** Soft sub-scores, each in `[0, 1]`. */
export interface CandidateScoreComponents {
  /** Pinned glossary-form hits over pinned + variant hits. */
  glossary: number
  /** Target/source length ratio inside the prose window. */
  length: number
  /** Repeated 6-gram penalty. */
  repetition: number
  /** Untranslated Latin share. */
  untranslated: number
}

/** Relative weight of every soft sub-score. */
export interface SoftWeights {
  glossary: number
  length: number
  repetition: number
  untranslated: number
}

/** Default weights: glossary and script adherence dominate, repetition is a light guard. */
export const DEFAULT_SOFT_WEIGHTS: SoftWeights = {
  glossary: 0.3,
  length: 0.25,
  repetition: 0.2,
  untranslated: 0.25,
}

/** Everything `scoreCandidate`/`pickBest` need to judge a reply. */
export interface ScoreOptions {
  stage: CandidateStage
  /** Source text of the prompt (EN, `<term>` tags allowed). Translation gates only. */
  source?: string
  /** Glossary used for the adherence sub-score. */
  glossary?: Glossary
  /** Source chapter needed by the summary schema gate. */
  summarySource?: ChapterSource
  /** Override the default soft weights. */
  weights?: Partial<SoftWeights>
}

/** One judged candidate. */
export interface CandidateEvaluation {
  id: string
  /** Hard-gated candidates score `0` and can never win. */
  score: number
  components: CandidateScoreComponents
  hardGates: CandidateGateCode[]
  /** Warning count from the line-parity gate (used as the first tie-break). */
  warnings: number
  /** Human-readable sub-score trace. */
  findings: string[]
  eligible: boolean
}

export interface RejectedCandidate {
  id: string
  reason: CandidateGateCode | 'lower-score'
}

export interface PickResult {
  winner: CandidateResult | undefined
  ranking: CandidateEvaluation[]
  rejected: RejectedCandidate[]
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const CYRILLIC = /[\u0400-\u04ff]/g
const CYRILLIC_WORD = /[\u0400-\u04ff]+/gu
const WORD = /[\p{L}\p{N}]+/gu
const METADATA_RESIDUE = /<\/?(?:terms|result)\b[^>]*>/i

const VOWELS = new Set([...'аеёиоуыэюя'])
/**
 * Noun/adjective case endings used by the glossary adherence matcher. Longest first;
 * deliberately no `ия` so a drifting name (`Надия`) does not collapse onto `Надя`.
 */
const MATCH_ENDINGS = (
  'ами ями ыми ими ого его ому ему ая яя ое ее ые ие ый ий ой ей ом ем ' +
  'ам ям ах ях ую юю ых их ым им а я у ю е и ы о ь й'
).split(' ')
const NAME_ENDINGS = [
  'ой',
  'ей',
  'ом',
  'ем',
  'ам',
  'ям',
  'ах',
  'ях',
  '',
  'а',
  'я',
  'у',
  'ю',
  'е',
  'и',
  'ы',
]

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n))
}

function count(re: RegExp, text: string): number {
  return text.match(re)?.length ?? 0
}

/** Strip a Russian case ending to get the shared stem; `Надя` and `Нади` both yield `Над`. */
function russianStem(form: string): string {
  for (const ending of NAME_ENDINGS) {
    if (ending !== '' && form.endsWith(ending) && form.length - ending.length >= 2) {
      return form.slice(0, -ending.length)
    }
  }
  return form
}

/** Every simple inflection of a stem using the allowed name endings. */
function inflections(form: string): string[] {
  const stem = russianStem(form)
  return NAME_ENDINGS.map((ending) => stem + ending)
}

/** Stem used for inflected-form matching; keeps stems shorter than three letters whole. */
function matchStem(word: string): string {
  const lower = word.toLowerCase()
  for (const ending of MATCH_ENDINGS) {
    const keep = lower.length - ending.length
    if (lower.endsWith(ending) && keep >= 3) return lower.slice(0, keep)
  }
  return lower
}

function cyrillicWords(text: string): string[] {
  return (text.match(CYRILLIC_WORD) ?? []).map((word) => word.toLowerCase())
}

/** Count contiguous phrase occurrences where each word is exact or shares a stem. */
function countInflectedPhrase(text: string, phrase: string): number {
  const wanted = cyrillicWords(phrase)
  if (wanted.length === 0) return 0
  const tokens = cyrillicWords(text)
  let count = 0
  for (let start = 0; start <= tokens.length - wanted.length; ) {
    let matched = true
    for (let offset = 0; offset < wanted.length; offset++) {
      const token = tokens[start + offset] ?? ''
      const form = wanted[offset] ?? ''
      if (token !== form && matchStem(token) !== matchStem(form)) {
        matched = false
        break
      }
    }
    if (matched) {
      count++
      start += wanted.length
    } else {
      start++
    }
  }
  return count
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost)
    }
    prev = cur
  }
  return prev[b.length] ?? 0
}

function commonPrefixLength(a: string, b: string): number {
  let length = 0
  const limit = Math.min(a.length, b.length)
  while (length < limit && a[length] === b[length]) length++
  return length
}

function vowelCount(word: string): number {
  let total = 0
  for (const char of word) if (VOWELS.has(char)) total++
  return total
}

/**
 * A token drifts from a pinned form when it is one edit away with a shared two-letter prefix
 * (`Дойл` ↔ `Доул`, `Надия` ↔ `Нади`) or two edits away after the first letter with the same
 * vowel count (`Фиона` ↔ `Файона`). Mirrors the name-drift heuristic of the sample
 * `compare-runs` script; kept here so the scorer has no sample dependency.
 */
function isNameVariant(token: string, form: string): boolean {
  if (token[0] !== form[0]) return false
  const distance = levenshtein(token, form)
  if (distance === 1 && commonPrefixLength(token, form) >= 2) return true
  return (
    distance === 2 &&
    token.length >= 5 &&
    vowelCount(token) === vowelCount(form) &&
    commonPrefixLength(token, form) <= 1
  )
}

function wordCount(text: string): number {
  return text.match(WORD)?.length ?? 0
}

/** `1` inside `[low, high]`, decaying to `0` at `falloff` beyond either edge. */
function windowScore(ratio: number, low: number, high: number, falloff: number): number {
  if (ratio >= low && ratio <= high) return 1
  const distance = ratio < low ? low - ratio : ratio - high
  return clamp01(1 - distance / falloff)
}

// ---------------------------------------------------------------------------
// Soft sub-scores
// ---------------------------------------------------------------------------

/** Pinned form hits ÷ (pinned + variant hits); `null` when the glossary has no RU forms. */
function glossaryScore(text: string, glossary: Glossary | undefined): number | null {
  if (glossary === undefined) return null
  const phrases: string[] = []
  const formTokens = new Set<string>()
  for (const term of glossary.terms) {
    const ru = typeof term.ru === 'string' ? term.ru.trim() : ''
    if (ru === '') continue
    phrases.push(ru)
    for (const token of ru.match(CYRILLIC_WORD) ?? []) formTokens.add(token.toLowerCase())
  }
  if (phrases.length === 0 || formTokens.size === 0) return null

  const correct = new Set<string>()
  for (const token of formTokens) {
    for (const form of inflections(token)) correct.add(form)
  }
  const stems = new Set([...formTokens].map(matchStem))

  let pinned = 0
  for (const phrase of new Set(phrases)) pinned += countInflectedPhrase(text, phrase)

  const lowercaseSeen = new Set<string>()
  const tokens = text.match(CYRILLIC_WORD) ?? []
  for (const token of tokens) {
    if (/[а-яё]/.test(token[0] ?? '')) lowercaseSeen.add(token.toLowerCase())
  }

  let variants = 0
  for (const raw of tokens) {
    const token = raw.toLowerCase()
    if (token.length < 4 || correct.has(token) || stems.has(matchStem(token))) continue
    if (!/[А-ЯЁ]/.test(raw[0] ?? '')) continue
    if (lowercaseSeen.has(token)) continue
    if ([...formTokens].some((form) => isNameVariant(token, form))) variants++
  }

  if (pinned + variants === 0) return 1
  return pinned / (pinned + variants)
}

/** Repeated 6-gram penalty; `null` when the reply is too short to say anything. */
function repetitionScore(text: string): number | null {
  const tokens = text.toLowerCase().match(WORD) ?? []
  if (tokens.length < 6) return null
  const grams = new Set<string>()
  const total = tokens.length - 5
  for (let i = 0; i < total; i++) grams.add(tokens.slice(i, i + 6).join(' '))
  const ratio = total === 0 ? 0 : (total - grams.size) / total
  return clamp01(1 - ratio * 5)
}

/** Untranslated Latin share of all letters; `null` when there are no letters. */
function untranslatedScore(text: string): number | null {
  const latin = count(/[A-Za-z]/g, text)
  const cyrillic = count(CYRILLIC, text)
  const letters = latin + cyrillic
  if (letters === 0) return null
  const share = latin / letters
  return clamp01(1 - share / MAX_UNTRANSLATED_SHARE)
}

/** Target/source word-ratio score for RU/EN prose; `null` without a usable source. */
function lengthScore(target: string, source: string): { value: number; ratio: number } | null {
  const sourceWords = wordCount(source)
  if (sourceWords === 0) return null
  const ratio = wordCount(target) / sourceWords
  return { value: windowScore(ratio, 0.75, 1.05, 0.25), ratio }
}

// ---------------------------------------------------------------------------
// Hard gates and scoring
// ---------------------------------------------------------------------------

function hardGates(
  candidate: CandidateResult,
  options: ScoreOptions,
): {
  gates: CandidateGateCode[]
  warnings: number
  findings: string[]
} {
  const gates: CandidateGateCode[] = []
  const findings: string[] = []
  let warnings = 0

  if (candidate.error !== undefined) gates.push('error')
  if (candidate.content.trim() === '') gates.push('empty')
  if (candidate.finishReason === 'length') gates.push('finish-reason-length')
  if (METADATA_RESIDUE.test(candidate.content)) gates.push('metadata-residue')

  if (options.stage === 'translate' && options.source !== undefined) {
    const source = stripTerms(options.source).trim()
    if (source !== '') {
      const report = lintLineParity(source, candidate.content, {
        cyrillicSeverity: 'error',
        untranslatedSeverity: 'warn',
      })
      warnings = report.warnings
      for (const issue of report.issues) {
        if (issue.severity === 'error' && !gates.includes(issue.code)) gates.push(issue.code)
      }
    }
  }

  if (options.stage === 'summary' && options.summarySource !== undefined) {
    const validation = validateSummary(candidate.content, options.summarySource)
    if (!validation.ok) {
      gates.push('summary-invalid')
      findings.push(`summary=${validation.reason}`)
    }
  }

  return { gates, warnings, findings }
}

/**
 * Judge one candidate: hard gates first, then the weighted soft score. The soft components
 * stay in `[0, 1]`; a gated candidate keeps its components for the report but scores `0`.
 */
export function scoreCandidate(
  candidate: CandidateResult,
  options: ScoreOptions,
): CandidateEvaluation {
  const { gates, warnings, findings } = hardGates(candidate, options)
  const weights: SoftWeights = { ...DEFAULT_SOFT_WEIGHTS, ...options.weights }
  const components: CandidateScoreComponents = {
    glossary: 1,
    length: 1,
    repetition: 1,
    untranslated: 1,
  }

  let weighted = 0
  let applied = 0
  const add = (key: keyof SoftWeights, value: number, detail: string): void => {
    components[key] = round6(value)
    weighted += weights[key] * value
    applied += weights[key]
    findings.push(detail)
  }

  const adherence = glossaryScore(candidate.content, options.glossary)
  if (adherence === null) findings.push('glossary=n/a')
  else add('glossary', adherence, `glossary=${round6(adherence)}`)

  if (options.stage === 'translate' && options.source !== undefined) {
    const source = stripTerms(options.source).trim()
    const length = lengthScore(candidate.content, source)
    if (length === null) findings.push('length=n/a')
    else add('length', length.value, `length=${round6(length.ratio)}`)

    const untranslated = untranslatedScore(candidate.content)
    if (untranslated === null) findings.push('untranslated=n/a')
    else add('untranslated', untranslated, `untranslated=${round6(untranslated)}`)
  } else {
    findings.push('length=n/a', 'untranslated=n/a')
  }

  const repetition = repetitionScore(candidate.content)
  if (repetition === null) findings.push('repetition=n/a')
  else add('repetition', repetition, `repetition=${round6(repetition)}`)

  const soft = applied === 0 ? 1 : weighted / applied
  const eligible = gates.length === 0
  return {
    id: candidate.id,
    score: eligible ? round6(clamp01(soft)) : 0,
    components,
    hardGates: gates,
    warnings,
    findings,
    eligible,
  }
}

/**
 * Pick the best candidate, deterministically. Ordering: eligible before gated, higher score,
 * fewer parity warnings, lower latency, then id. Ties therefore never depend on input order.
 */
export function pickBest(
  candidates: readonly CandidateResult[],
  options: ScoreOptions,
): PickResult {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  const ranking = candidates
    .map((candidate) => scoreCandidate(candidate, options))
    .sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1
      if (b.score !== a.score) return b.score - a.score
      if (a.warnings !== b.warnings) return a.warnings - b.warnings
      const latencyA = byId.get(a.id)?.latencyMs ?? 0
      const latencyB = byId.get(b.id)?.latencyMs ?? 0
      if (latencyA !== latencyB) return latencyA - latencyB
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })

  const winnerEvaluation = ranking.find((evaluation) => evaluation.eligible)
  const winner = winnerEvaluation === undefined ? undefined : byId.get(winnerEvaluation.id)
  const rejected: RejectedCandidate[] = ranking
    .filter((evaluation) => evaluation.id !== winnerEvaluation?.id)
    .map((evaluation) => ({
      id: evaluation.id,
      reason: evaluation.hardGates[0] ?? 'lower-score',
    }))

  return { winner, ranking, rejected }
}

// ---------------------------------------------------------------------------
// Per-call candidate report (JSONL)
// ---------------------------------------------------------------------------

/** One candidate row of a report entry. */
export interface CandidateReportRow {
  id: string
  tool: string
  model: string
  eligible: boolean
  score: number
  /** Soft sub-scores; absent when the writer only has a single score (the T257 fan-out). */
  components?: CandidateScoreComponents
  hardGates?: CandidateGateCode[]
  warnings?: number
  latencyMs: number
  completionTokens: number
  finishReason?: string
  error?: string
  /** Raw reply, kept so a report can be turned into preference pairs offline (T259). */
  content?: string
}

/** One JSONL line: everything needed to analyse a scored call later. */
export interface CandidateReportEntry {
  stage: CandidateStage
  chapter?: number
  promptHash: string
  /** Exact prompt the candidates answered; absent from reports written before T259. */
  prompt?: { system: string; user: string }
  candidates: CandidateReportRow[]
  winner: string | null
  scoreGap: number
}

/** Stable prompt fingerprint for the report. */
export function hashPrompt(text: string): string {
  return createHash('sha256').update(text, 'utf-8').digest('hex')
}

/** Append one report entry as a single JSONL line (creates the parent directory). */
export function appendCandidateReport(path: string, entry: CandidateReportEntry): void {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, `${JSON.stringify(entry)}\n`, 'utf-8')
}

/** Read a JSONL report back; a missing file is an empty report. */
export function readCandidateReport(path: string): CandidateReportEntry[] {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf-8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as CandidateReportEntry)
}

/** Build a report entry from a pick result plus the call metadata. */
export function buildCandidateReport(
  candidates: readonly CandidateResult[],
  result: PickResult,
  meta: { stage: CandidateStage; chapter?: number; promptHash: string },
): CandidateReportEntry {
  const evaluations = new Map(result.ranking.map((evaluation) => [evaluation.id, evaluation]))
  const scoreGap =
    result.ranking.length >= 2
      ? round6((result.ranking[0]?.score ?? 0) - (result.ranking[1]?.score ?? 0))
      : 0
  return {
    stage: meta.stage,
    ...(meta.chapter !== undefined ? { chapter: meta.chapter } : {}),
    promptHash: meta.promptHash,
    candidates: candidates.map((candidate) => {
      const evaluation = evaluations.get(candidate.id)
      return {
        id: candidate.id,
        tool: candidate.tool,
        model: candidate.model,
        eligible: evaluation?.eligible ?? false,
        score: evaluation?.score ?? 0,
        components: evaluation?.components ?? {
          glossary: 0,
          length: 0,
          repetition: 0,
          untranslated: 0,
        },
        hardGates: evaluation?.hardGates ?? [],
        warnings: evaluation?.warnings ?? 0,
        latencyMs: candidate.latencyMs,
        completionTokens: candidate.completionTokens,
        ...(candidate.finishReason !== undefined ? { finishReason: candidate.finishReason } : {}),
        ...(candidate.error !== undefined ? { error: candidate.error } : {}),
      }
    }),
    winner: result.winner?.id ?? null,
    scoreGap,
  }
}
