/**
 * Turn the scored-candidate report (`.mt/scored-candidates.jsonl`, T257) into SFT/DPO
 * preference pairs.
 *
 *   npx tsx scripts/export-preference-pairs.ts \
 *     --in .mt/scored-candidates.jsonl --out .mt/preference-pairs.jsonl
 *
 * One output line per scored call: the winning reply as `chosen`, the best-scoring loser as
 * `rejected`. Calls closer than `MIN_SCORE_GAP` are noise, identical replies carry no signal,
 * and a repeated `promptHash + chosen` is a duplicate. The export is an offline step: the
 * scorer never sees these labels, so nothing here can leak back into a run. The `schema` field
 * versions the line shape for the training-side consumer.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Line-shape version for the training-side consumer (`machinum-sft`). */
export const PREFERENCE_SCHEMA = 1
/** Calls below this top-two gap are a coin flip, not a label. */
export const MIN_SCORE_GAP = 0.1

export interface PreferencePair {
  schema: number
  stage: string
  chapter?: number
  system: string
  user: string
  chosen: string
  rejected: string
  scoreGap: number
  models: { chosen: string; rejected: string }
}

export interface PreferenceDrops {
  malformed: number
  identical: number
  gap: number
  duplicate: number
}

export interface PreferenceExport {
  pairs: PreferencePair[]
  dropped: PreferenceDrops
  /** Pairs per stage, in first-seen order. */
  byStage: Array<{ stage: string; pairs: number }>
}

interface PairSide {
  id: string
  content: string
  score: number
  model: string
}

interface ParsedEntry {
  stage: string
  chapter?: number
  promptHash: string
  system: string
  user: string
  winner: PairSide
  rejected: PairSide
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000
}

function normalise(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function parseSide(value: unknown): PairSide | undefined {
  if (!isRecord(value)) return undefined
  const content = typeof value.content === 'string' ? value.content : undefined
  if (content === undefined || content.trim() === '') return undefined
  const id = nonEmpty(value.id)
  return {
    id: id ?? '',
    content,
    score: finite(value.score) ?? 0,
    model: nonEmpty(value.model) ?? id ?? '',
  }
}

/** One report line, or `undefined` when it cannot produce a pair. */
function parseEntry(value: unknown): ParsedEntry | undefined {
  if (!isRecord(value)) return undefined
  const stage = nonEmpty(value.stage)
  const promptHash = nonEmpty(value.promptHash)
  const winnerId = nonEmpty(value.winner)
  const prompt = isRecord(value.prompt) ? value.prompt : undefined
  const system = prompt && typeof prompt.system === 'string' ? prompt.system : undefined
  const user = prompt ? nonEmpty(prompt.user) : undefined
  if (
    stage === undefined ||
    promptHash === undefined ||
    winnerId === undefined ||
    system === undefined ||
    user === undefined ||
    !Array.isArray(value.candidates)
  ) {
    return undefined
  }
  const sides = value.candidates
    .filter((row) => isRecord(row) && row.id === winnerId)
    .map(parseSide)
    .filter((side): side is PairSide => side !== undefined)
  const winner = sides[0]
  if (winner === undefined) return undefined
  const losers = value.candidates
    .filter((row) => isRecord(row) && row.id !== winnerId)
    .map(parseSide)
    .filter((side): side is PairSide => side !== undefined)
    // Highest score wins; the id keeps the pick deterministic on a tie.
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const rejected = losers[0]
  if (rejected === undefined) return undefined
  const chapter = finite(value.chapter)
  return {
    stage,
    ...(chapter !== undefined ? { chapter } : {}),
    promptHash,
    system,
    user,
    winner,
    rejected,
  }
}

function parseLines(jsonl: string): unknown[] {
  return jsonl
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      try {
        return JSON.parse(line) as unknown
      } catch {
        return undefined
      }
    })
}

export function exportPreferencePairs(
  jsonl: string,
  options: { minGap?: number } = {},
): PreferenceExport {
  const minGap = options.minGap ?? MIN_SCORE_GAP
  const dropped: PreferenceDrops = { malformed: 0, identical: 0, gap: 0, duplicate: 0 }
  const pairs: PreferencePair[] = []
  const seen = new Set<string>()
  const stageCounts = new Map<string, number>()

  for (const raw of parseLines(jsonl)) {
    const entry = parseEntry(raw)
    if (entry === undefined) {
      dropped.malformed++
      continue
    }
    const scoreGap = round6(entry.winner.score - entry.rejected.score)
    if (scoreGap < minGap) {
      dropped.gap++
      continue
    }
    if (normalise(entry.winner.content) === normalise(entry.rejected.content)) {
      dropped.identical++
      continue
    }
    const key = `${entry.promptHash}\u0000${entry.winner.content}`
    if (seen.has(key)) {
      dropped.duplicate++
      continue
    }
    seen.add(key)
    pairs.push({
      schema: PREFERENCE_SCHEMA,
      stage: entry.stage,
      ...(entry.chapter !== undefined ? { chapter: entry.chapter } : {}),
      system: entry.system,
      user: entry.user,
      chosen: entry.winner.content,
      rejected: entry.rejected.content,
      scoreGap,
      models: { chosen: entry.winner.model, rejected: entry.rejected.model },
    })
    stageCounts.set(entry.stage, (stageCounts.get(entry.stage) ?? 0) + 1)
  }

  return {
    pairs,
    dropped,
    byStage: [...stageCounts].map(([stage, count]) => ({ stage, pairs: count })),
  }
}

function writePairs(path: string, pairs: readonly PreferencePair[]): void {
  mkdirSync(dirname(path), { recursive: true })
  const body = pairs.map((pair) => `${JSON.stringify(pair)}\n`).join('')
  const temp = `${path}.tmp`
  writeFileSync(temp, body, 'utf-8')
  renameSync(temp, path)
}

const DEFAULT_IN = '.mt/scored-candidates.jsonl'
const DEFAULT_OUT = '.mt/preference-pairs.jsonl'

interface CliOptions {
  input: string
  output: string
}

export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { input: DEFAULT_IN, output: DEFAULT_OUT }
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (value === undefined) throw new Error(`missing value for ${flag ?? 'flag'}`)
    if (flag === '--in') options.input = value
    else if (flag === '--out') options.output = value
    else throw new Error(`unknown flag: ${flag}`)
  }
  return options
}

export function runCli(argv: readonly string[]): number {
  let options: CliOptions
  try {
    options = parseArgs(argv)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
  if (!existsSync(options.input)) {
    process.stderr.write(`report not found: ${options.input}\n`)
    return 1
  }
  const result = exportPreferencePairs(readFileSync(options.input, 'utf-8'))
  writePairs(options.output, result.pairs)
  const { malformed, identical, gap, duplicate } = result.dropped
  const dropped = malformed + identical + gap + duplicate
  process.stdout.write(
    `pairs=${result.pairs.length} dropped=${dropped} (identical=${identical}|gap=${gap}|malformed=${malformed}|duplicate=${duplicate})\n`,
  )
  for (const row of result.byStage) process.stdout.write(`stage=${row.stage} pairs=${row.pairs}\n`)
  process.stdout.write(`out=${options.output}\n`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  process.exit(runCli(process.argv.slice(2)))
}
