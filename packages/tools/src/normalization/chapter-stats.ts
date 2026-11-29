import {
  DEFAULT_THRESHOLD_FACTOR,
  bodyCharsOf,
  chapterBodyOf,
  exceedsThreshold,
  meanLength,
  thresholdOf,
} from '@mt/common'
import {
  batchMembersOf,
  category,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  metaArg,
  setVariable,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange } from '@mt/core'
import { VERSION } from '../constants.js'
import { appendMdOutput } from '../core/md-outputs.js'

/**
 * Chapter measurement and the deterministic `schema/stats.json` artefact.
 *
 * `bodyChars` excludes the leading `# ` H1 line. The artefact has a stable key order and rounds
 * ratios to four decimals, so a rerun is byte-identical.
 *
 * The threshold math (body definition, mean, `mean × factor`) is shared with
 * `@mt/filters`'s `chapter-longer-than-avg` through `@mt/common`, so the filter that keeps
 * oversized chapters and the tool that splits them cannot drift apart.
 */

// Re-exported: `chapterBodyOf`/`bodyCharsOf` moved to `@mt/common` (public API unchanged).
export { bodyCharsOf, chapterBodyOf }

/** Variable carrying one chapter's measured row between the two glue stages. */
export const VAR_CHAPTER_STATS = 'chapterStats'

/** Per-chapter measurement before the book-level ratios are known. */
export interface ChapterMeasure {
  n: number
  id: string
  words: number
  bodyChars: number
  tokens: number
}

export interface ChapterStats extends ChapterMeasure {
  ratioToMean: number
  oversize: boolean
}

export interface BookStats {
  chapters: number
  totalWords: number
  totalTokens: number
  mean: number
  median: number
  threshold: number
}

/** The `chapters/schema/stats.json` shape (stable key order, no timestamps). */
export interface StatsArtifact {
  version: number
  unit: 'bodyChars'
  factor: number
  book: BookStats
  chapters: ChapterStats[]
  oversize: number[]
}

// constants-allow: value derived from runtime/module state
const FACTOR = DEFAULT_THRESHOLD_FACTOR

/** Round to four decimals so a rerun serializes byte-identically. */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/** Aggregate the measured chapters into the deterministic stats artefact. */
export function buildStats(measures: readonly ChapterMeasure[]): StatsArtifact {
  const ordered = [...measures].sort((left, right) => left.n - right.n)
  const bodyChars = ordered.map((measure) => measure.bodyChars)
  const chapters = ordered.length
  const mean = round4(meanLength(bodyChars))
  const threshold = round4(thresholdOf(mean, FACTOR))

  const rows: ChapterStats[] = ordered.map((measure) => ({
    n: measure.n,
    id: measure.id,
    words: measure.words,
    bodyChars: measure.bodyChars,
    tokens: measure.tokens,
    ratioToMean: mean > 0 ? round4(measure.bodyChars / mean) : 0,
    oversize: exceedsThreshold(measure.bodyChars, threshold),
  }))

  return {
    version: VERSION,
    unit: 'bodyChars',
    factor: FACTOR,
    book: {
      chapters,
      totalWords: ordered.reduce((sum, measure) => sum + measure.words, 0),
      totalTokens: ordered.reduce((sum, measure) => sum + measure.tokens, 0),
      mean,
      median: round4(median(bodyChars)),
      threshold,
    },
    chapters: rows,
    oversize: rows.filter((row) => row.oversize).map((row) => row.n),
  }
}

/**
 * Stage A (runs on `batch://members`): turns the `chapterNum`, `wordCount` and `tokenCount`
 * written by the shipped tools into this chapter's row.
 */
export const collectChapterStats = defineTool<string, string>({
  name: 'collect-chapter-stats',
  version: '1.0.0',
  description:
    'Stores the chapter number, words, body characters and tokens of one batch member as `chapterStats`.',
  args: [
    itemArg({ type: 'string', description: 'chapter markdown to measure' }),
    metaArg({
      name: 'chapterNum',
      type: 'number',
      default: '0',
      description: 'chapter number used as the row id',
    }),
    variableArg({
      name: 'wordCount',
      type: 'number',
      description: 'word count written by word-counter; fallback: whitespace split of the item',
    }),
    variableArg({
      name: 'tokenCount',
      type: 'number',
      description: 'token count written by the tokenizer stage; fallback 0',
    }),
    variableArg({
      name: 'chapterStats',
      type: 'object',
      direction: 'out',
      description: '{ n, id, words, bodyChars, tokens } row read by write-stats',
    }),
  ],
  annotations: [
    tool('TL262', {
      name: 'collect-chapter-stats',
      description: 'Measures one chapter (words, body characters, tokens).',
      refs: [],
    }),
    category(['statistics']),
  ],
  async invoke(env) {
    const n = Number(env.meta.chapterNum ?? 0)
    const measure: ChapterMeasure = {
      n,
      id: String(n),
      words:
        getVariable<number>(env, 'wordCount') ?? itemOf(env).split(/\s+/).filter(Boolean).length,
      bodyChars: bodyCharsOf(itemOf(env)),
      tokens: getVariable<number>(env, 'tokenCount') ?? 0,
    }
    return setVariable(env, VAR_CHAPTER_STATS, measure)
  },
})

/**
 * Aggregation stage (runs on `batch://group`): turns every member's `chapterStats` into one
 * deterministic `stats.json` md output intent (no timestamps, chapters sorted by `n`).
 */
export const writeStats = defineTool<unknown, unknown>({
  name: 'write-stats',
  version: '1.0.0',
  description:
    'Emits schema/stats.json from the `chapterStats` rows of every member of the batch package.',
  args: [
    variableArg({
      name: 'chapterStats',
      type: 'object',
      direction: 'in',
      description: 'measured row of every batch member',
    }),
    variableArg({
      name: 'mdOutputs',
      type: 'array',
      direction: 'out',
      description: 'schema/stats.json md output intent',
    }),
  ],
  annotations: [
    tool('TL263', {
      name: 'write-stats',
      description: 'Emits the deterministic book chapter-size artefact.',
      refs: ['UC056'],
    }),
    category(['statistics']),
  ],
  async invoke(env: Exchange<unknown>) {
    const members = batchMembersOf<unknown>(env) ?? []
    const measures = members
      .map((member) => getVariable<ChapterMeasure>(member, VAR_CHAPTER_STATS))
      .filter((measure): measure is ChapterMeasure => measure !== undefined)
    const artifact = buildStats(measures)
    return appendMdOutput(withItem(env, ''), {
      name: 'stats',
      subdir: '',
      filename: 'stats.json',
      content: `${JSON.stringify(artifact, null, 2)}\n`,
    })
  },
})
