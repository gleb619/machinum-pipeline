import { readFileSync } from 'node:fs'
import {
  MD_OUTPUTS_VARIABLE,
  QUALITY_CHAPTERS_URI,
  QUALITY_SOURCE_URI,
  batchMembersOf,
  category,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  metaArg,
  registry,
  setVariable,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { VERSION } from '../constants.js'
import { DEFAULT_CHAPTERS_URI, resolveChaptersDir } from '../core/chapters-uri.js'
import { compactArrays } from '../core/json-format.js'
import { appendMdOutput } from '../core/md-outputs.js'
import { bodyCharsOf } from '../normalization/chapter-stats.js'
import {
  readStats,
  resolveJsonArtifactPath,
  resolveStatsPath,
} from '../normalization/stats-path.js'
import { resolveTunedStr } from '../resolve-constants.js'
import {
  type ChapterQualityFields,
  VAR_CHAPTER_QUALITY,
  fieldsOfRow,
  finiteFields,
} from './chapter-quality-frontmatter.js'
import {
  type ChapterQuality,
  THRESHOLDS,
  analyzeChapter,
  chapterBody,
  collectProperNouns,
  properNounSourcesOf,
  reasonsOf,
  round2,
} from './chapter-signals.js'
import type { QualityReason, QualityThresholds } from './chapter-signals.js'

/**
 * Offline quality gate behind the translate/preprocess branch.
 *
 * Every signal is offline and runs on the English source; no LLM is resolved or called. Phase
 * 01 stores the book-only signals in a `schema/quality-signals.json` sidecar; phase 03 adds the
 * proper-noun-aware pass and writes `schema/quality.json`. Chapter markdown is never rewritten.
 * Paths and the proper-noun corpus are the caller's policy, not this module's.
 *
 * The measurement itself (thresholds, proper nouns, the per-signal stages) lives in
 * `chapter-signals.ts`, the optional chapter frontmatter copy in
 * `chapter-quality-frontmatter.ts`; this module aggregates the rows and owns the sidecar and
 * artifact tools. The re-exports keep this module's public surface unchanged for the
 * `@mt/tools` barrel.
 */

export {
  THRESHOLDS,
  analyzeChapter,
  collectProperNouns,
  findTypos,
  flawedQuoteParagraph,
  foreignScriptPct,
  isProperNoun,
  leakLines,
  properNounSourcesOf,
  quotePct,
} from './chapter-signals.js'
export type {
  ChapterQuality,
  ChapterSignals,
  ProperNounSources,
  QualityReason,
  QualityThresholds,
} from './chapter-signals.js'
export * from './chapter-quality-frontmatter.js'

/** A hard signal: any chapter tripping one forces the preprocess branch. */
// constants-allow: typed with a module-local type
const HARD_REASONS: readonly QualityReason[] = ['forbidden', 'structure', 'leaks']

export interface QualitySummary {
  passRate: number
  hard: number[]
}

/** `schema/quality.json` (stable key order, no timestamps). */
export interface QualityArtifact {
  version: number
  verdict: 'translate' | 'preprocess'
  source: string
  thresholds: QualityThresholds
  summary: QualitySummary
  chapters: ChapterQuality[]
}

/** One measured chapter row as carried between the quality stages. */
export type ChapterQualityRow = ChapterQualityFields & { n: number }

/** Sidecar file holding the CPU-only rows under `@schema`; never written into a chapter. */
export const QUALITY_SIGNALS_FILE = 'quality-signals.json'

/** Deterministic sidecar of the phase-01 rows (stable key order, no timestamps). */
export interface QualitySignalsArtifact {
  version: number
  source: string
  chapters: ChapterQualityRow[]
}

/** Aggregate the measured rows into the deterministic sidecar; chapters sort by `n`. */
export function buildQualitySignals(
  rows: readonly ChapterQualityRow[],
  source: string,
): QualitySignalsArtifact {
  return {
    version: VERSION,
    source,
    chapters: [...rows].sort((left, right) => left.n - right.n).map((row) => ({ ...row })),
  }
}

/** JSON in the repo formatter's shape; deterministic, trailing newline. */
export function serializeQualitySignals(artifact: QualitySignalsArtifact): string {
  return `${compactArrays(JSON.stringify(artifact, null, 2))}\n`
}

/** Read a sidecar written by {@link writeChapterQualitySignals}, keyed by chapter number. */
export function readQualitySignals(
  path: string,
  owner = 'collect-chapter-quality',
): Map<number, ChapterQualityFields> {
  let artifact: QualitySignalsArtifact
  try {
    artifact = JSON.parse(readFileSync(path, 'utf-8')) as QualitySignalsArtifact
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `${owner}: cannot read the quality signals sidecar '${path}': ${reason} Run the normalization quality stage first.`,
    )
  }
  const rows = new Map<number, ChapterQualityFields>()
  for (const chapter of artifact.chapters ?? []) {
    if (Number.isFinite(chapter.n)) rows.set(chapter.n, finiteFields(chapter) ?? {})
  }
  return rows
}

const qualityChaptersUri = QUALITY_CHAPTERS_URI || DEFAULT_CHAPTERS_URI

function thresholdsOf(overrides?: Partial<QualityThresholds>): QualityThresholds {
  return { ...THRESHOLDS, ...overrides }
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

export interface BuildQualityInput {
  chapters: readonly ChapterQuality[]
  source: string
  /** Informational only: an outlier is measured, never a fail reason. */
  ratioToMean?: ReadonlyMap<number, number>
  /** Overrides for the recorded thresholds; reasons are recomputed from the signals. */
  thresholds?: Partial<QualityThresholds>
}

function withThresholds(chapter: ChapterQuality, thresholds: QualityThresholds): ChapterQuality {
  const reasons = reasonsOf(chapter, thresholds)
  return { ...chapter, pass: reasons.length === 0, reasons }
}

/**
 * Deterministic artifact from the measured rows; chapter order is ascending `n`.
 *
 * `input.ratioToMean` is accepted from older callers but deliberately never reaches
 * `pass`/`reasons`: a chapter larger than 1.5x the mean is informational, not bad. The write
 * tool reads every signal from the chapter frontmatter instead.
 */
export function buildQuality(input: BuildQualityInput): QualityArtifact {
  const thresholds = thresholdsOf(input.thresholds)
  const chapters = [...input.chapters]
    .sort((left, right) => left.n - right.n)
    .map((chapter) => withThresholds(chapter, thresholds))
  const hard = chapters
    .filter((chapter) => chapter.reasons.some((reason) => HARD_REASONS.includes(reason)))
    .map((chapter) => chapter.n)
  const passing = chapters.filter((chapter) => chapter.pass).length
  const passRate = chapters.length > 0 ? passing / chapters.length : 0
  const verdict = passRate >= thresholds.passRate && hard.length === 0 ? 'translate' : 'preprocess'

  return {
    version: VERSION,
    verdict,
    source: input.source,
    thresholds,
    summary: { passRate: round2(passRate), hard },
    chapters,
  }
}

/**
 * JSON in the repo formatter's shape: Biome keeps short arrays inline. Long `chapters`/`reasons`
 * stay one value per line.
 */
export function serializeQuality(artifact: QualityArtifact): string {
  return `${compactArrays(JSON.stringify(artifact, null, 2))}\n`
}

/** Round to four decimals so the stored ratio matches the stats artefact. */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

/**
 * Drop a leading YAML frontmatter block and the blank separator line a writer adds after it,
 * keeping the markdown body (including its H1) byte-identical to the pre-frontmatter form.
 */
function withoutFrontmatter(markdown: string): string {
  const match = /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown)
  if (match === null) return markdown
  const rest = markdown.slice(match[0].length)
  return rest.startsWith('\n') ? rest.slice(1) : rest
}

/** Build a full quality row from the fields stored in a chapter's frontmatter. */
export function chapterQualityFromFields(n: number, fields: ChapterQualityFields): ChapterQuality {
  return {
    n,
    per1kTypos: fields.per1kTypos ?? 0,
    forbidden: fields.forbidden ?? 0,
    structure: fields.structure ?? 0,
    leaks: fields.leaks ?? 0,
    foreignPct: fields.foreignPct ?? 0,
    quotePct: fields.quotePct ?? 0,
    tokPerWord: fields.tokPerWord ?? 0,
    pass: false,
    reasons: [],
  }
}

/**
 * Resolve a lazily-built proper-noun corpus once per project context. The corpus files are
 * produced by earlier stages of the same run, so the thunk must stay lazy; the memo must not
 * outlive the project either, or a rerun after NER/glossary regeneration would keep stale names.
 */
function namesOfProject(
  cache: WeakMap<object, ReadonlySet<string>>,
  project: object,
  resolve: () => ReadonlySet<string>,
): ReadonlySet<string> {
  const cached = cache.get(project)
  if (cached !== undefined) return cached
  const names = resolve()
  cache.set(project, names)
  return names
}

/** Options of {@link createCollectChapterQuality}. */
export interface CollectChapterQualityOptions {
  /**
   * Lazy proper-noun corpus: a thunk, or a chapter-directory source (`chaptersDir` wins,
   * else `chaptersUri` expands through the project's URI aliases). Resolved once per project
   * context from `glossary.json`, `names.json` and `schema/entities.json`.
   */
  names?:
    | (() => ReadonlySet<string>)
    | { readonly chaptersUri?: string; readonly chaptersDir?: string }
  /** Record the book-derived length fields (`words`, `bodyChars`, `ratioToMean`). */
  length?: boolean
  /**
   * Map body characters to the book mean when `length` is on. A callback computes the ratio
   * directly; `{ statsUri, statsFile? }` reads `book.mean` lazily from the shared stats artefact.
   */
  ratioToMean?:
    | ((bodyChars: number) => number)
    | { readonly statsUri: string; readonly statsFile?: string }
  /**
   * Measure the typo signal (`true`, default). Phase 01 passes `false`: the typo signal needs
   * the proper-noun corpus, which only phase 03 has.
   */
  typos?: boolean
  /**
   * Earlier sidecar written by the phase-01 pass. Its length fields (`words`, `bodyChars`,
   * `ratioToMean`) merge into the measured row, so phase 03 needs no `stats.json`; the measured
   * signals always win.
   */
  previous?: { readonly signalsUri: string; readonly signalsFile?: string }
}

function properNounNames(
  names: NonNullable<CollectChapterQualityOptions['names']>,
  ctx: ToolContext,
): ReadonlySet<string> {
  if (typeof names === 'function') return names()
  return collectProperNouns(properNounSourcesOf(resolveChaptersDir(ctx, names)))
}

/** Stage A: measure one batch member and stash its row on the envelope. */
export function createCollectChapterQuality(options: CollectChapterQualityOptions = {}) {
  // Memo per project context: lazy corpus, dropped with the project.
  const namesByProject = new WeakMap<object, ReadonlySet<string>>()
  const meanByProject = new WeakMap<object, number>()
  const previousByProject = new WeakMap<object, Map<number, ChapterQualityFields>>()
  const previousOf = (n: number, ctx: ToolContext): ChapterQualityFields => {
    const previous = options.previous
    if (previous === undefined) return {}
    const project = ctx.run.global
    let rows = previousByProject.get(project)
    if (rows === undefined) {
      rows = readQualitySignals(
        resolveJsonArtifactPath(
          {
            artifactUri: previous.signalsUri,
            artifactFile: previous.signalsFile ?? QUALITY_SIGNALS_FILE,
          },
          ctx,
          'collect-chapter-quality',
        ),
        'collect-chapter-quality',
      )
      previousByProject.set(project, rows)
    }
    return rows.get(n) ?? {}
  }
  const ratioToMeanOf = (bodyChars: number, ctx: ToolContext): number | undefined => {
    const ratio = options.ratioToMean
    if (ratio === undefined) return undefined
    if (typeof ratio === 'function') return ratio(bodyChars)
    const project = ctx.run.global
    let mean = meanByProject.get(project)
    if (mean === undefined) {
      mean = readStats(
        resolveStatsPath(
          { statsUri: ratio.statsUri, statsFile: ratio.statsFile },
          ctx,
          'collect-chapter-quality',
        ),
        'collect-chapter-quality',
      ).book.mean
      meanByProject.set(project, mean)
    }
    return mean > 0 ? bodyChars / mean : 0
  }
  return defineTool<string, string>({
    name: 'collect-chapter-quality',
    version: '1.0.0',
    description: 'Measures the offline quality signals of one chapter.',
    annotations: [
      tool('TL266', {
        name: 'collect-chapter-quality',
        description: 'Measures one chapter’s offline quality signals.',
        refs: ['UC057'],
      }),
      category(['validator']),
    ],
    args: [
      itemArg({ type: 'string', description: 'English chapter markdown to measure' }),
      metaArg({
        name: 'chapterNum',
        type: 'number',
        description: 'chapter number recorded on the quality row',
      }),
      variableArg({
        name: VAR_CHAPTER_QUALITY,
        type: 'object',
        direction: 'out',
        description: 'measured chapter row (signals + optional length fields)',
      }),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext) {
      const n = Number(env.meta.chapterNum ?? 0)
      const namesOption =
        options.names ??
        (options.typos === false
          ? undefined
          : {
              chaptersUri: resolveTunedStr('QUALITY_CHAPTERS_URI', qualityChaptersUri, env, ctx),
            })
      const names = namesOption
        ? namesOfProject(namesByProject, ctx.run.global, () => properNounNames(namesOption, ctx))
        : undefined
      // Frontmatter of an earlier pass must never feed the signals, or a rerun drifts.
      const body = withoutFrontmatter(itemOf(env))
      const measured = await analyzeChapter(body, names, ctx, { typos: options.typos !== false })
      const { per1kTypos, ...bookSignals } = measured
      const signals = options.typos === false ? bookSignals : { per1kTypos, ...bookSignals }
      const bodyChars = bodyCharsOf(body)
      const ratioToMean = options.length ? ratioToMeanOf(bodyChars, ctx) : undefined
      const length = options.length
        ? {
            words: chapterBody(body).split(/\s+/).filter(Boolean).length,
            bodyChars,
            ...(ratioToMean === undefined ? {} : { ratioToMean: round4(ratioToMean) }),
          }
        : {}
      return setVariable(env, VAR_CHAPTER_QUALITY, {
        n,
        ...previousOf(n, ctx),
        ...signals,
        ...length,
      } satisfies ChapterQualityFields & { n: number })
    },
  })
}

/** Stage A with no project-specific proper-noun corpus. */
export const collectChapterQuality = createCollectChapterQuality()

export interface WriteQualityToolOptions {
  /**
   * Analysed source recorded in the artefact. A string expands at invoke time through the
   * project's URI aliases; a thunk is called unchanged.
   */
  source?: string | (() => string)
  /** Overrides for the recorded thresholds; reasons are recomputed from the signals. */
  thresholds?: Partial<QualityThresholds>
}

/**
 * Stage B: aggregate the `chapterQuality` rows, log the verdict and emit
 * `schema/quality.json`. The rows come from {@link createCollectChapterQuality}; the chapter
 * markdown is measured earlier and never rewritten.
 */
export function createWriteQualityTool(options: WriteQualityToolOptions = {}) {
  return defineTool<unknown, unknown>({
    name: 'write-quality',
    version: '1.0.0',
    description:
      'Emits schema/quality.json from the collected chapter rows and logs the translate/preprocess verdict.',
    annotations: [
      tool('TL267', {
        name: 'write-quality',
        description: 'Aggregates chapter quality fields and records the branch verdict.',
        refs: ['UC057'],
      }),
      category(['analyzer']),
    ],
    args: [
      itemArg({
        required: false,
        description: 'batch package of chapter markdown measured by collect-chapter-quality',
      }),
      variableArg({
        name: VAR_CHAPTER_QUALITY,
        type: 'object',
        direction: 'in',
        description: 'measured row of every batch member',
      }),
      variableArg({
        name: MD_OUTPUTS_VARIABLE,
        type: 'array',
        direction: 'out',
        description: 'md:// write intents carrying `schema/quality.json`',
      }),
    ],
    async invoke(env, ctx) {
      const members = batchMembersOf<unknown>(env) ?? []
      const rows = members.map((member) => {
        const row = getVariable<ChapterQualityRow>(member, VAR_CHAPTER_QUALITY)
        if (!row) {
          throw new Error(
            `write-quality: chapter ${Number(member.meta.chapterNum ?? 0)} has no ${VAR_CHAPTER_QUALITY} variable — run collect-chapter-quality first`,
          )
        }
        if (row.bodyChars === undefined || row.ratioToMean === undefined) {
          throw new Error(
            `write-quality: chapter ${row.n} is missing bodyChars/ratioToMean — run the normalization quality stage first`,
          )
        }
        return chapterQualityFromFields(row.n, row)
      })
      const source =
        options.source ?? resolveTunedStr('QUALITY_SOURCE_URI', QUALITY_SOURCE_URI, env, ctx)
      const expandedSource =
        typeof source === 'function'
          ? source()
          : registry.expandAliases(source, ctx.run.global?.settings)
      const artifact = buildQuality({
        chapters: rows,
        source: expandedSource,
        thresholds: options.thresholds,
      })
      ctx.run.logger.info(
        `quality verdict=${artifact.verdict} passRate=${artifact.summary.passRate} hard=${artifact.summary.hard.length}`,
      )
      return appendMdOutput(env, {
        name: 'quality',
        subdir: 'schema',
        filename: 'quality.json',
        content: serializeQuality(artifact),
      })
    },
  })
}

export const writeQuality = createWriteQualityTool()

/**
 * Aggregate stage: turns every member's `chapterQuality` row into one deterministic
 * `schema/quality-signals.json` sidecar. Chapter markdown is never rewritten.
 */
export const writeChapterQualitySignals = defineTool<unknown, unknown>({
  name: 'write-chapter-quality-signals',
  version: '1.0.0',
  description:
    'Emits schema/quality-signals.json from the chapterQuality rows of every batch member.',
  annotations: [
    tool('TL292', {
      name: 'write-chapter-quality-signals',
      description: 'Persists the CPU-only chapter quality rows as a schema sidecar.',
      refs: ['UC057'],
    }),
    category(['serializer']),
  ],
  args: [
    itemArg({
      required: false,
      description: 'batch package of chapter markdown measured by collect-chapter-quality',
    }),
    variableArg({
      name: VAR_CHAPTER_QUALITY,
      type: 'object',
      direction: 'in',
      description: 'measured row of every batch member',
    }),
    variableArg({
      name: MD_OUTPUTS_VARIABLE,
      type: 'array',
      direction: 'out',
      description: 'schema/quality-signals.json md output intent',
    }),
  ],
  async invoke(env, ctx) {
    const members = batchMembersOf<unknown>(env) ?? []
    const rows: ChapterQualityRow[] = []
    for (const member of members) {
      const row = getVariable<ChapterQualityRow>(member, VAR_CHAPTER_QUALITY)
      if (row !== undefined) rows.push({ n: row.n, ...fieldsOfRow(row) })
    }
    const source = resolveTunedStr('QUALITY_SOURCE_URI', QUALITY_SOURCE_URI, env, ctx)
    const expandedSource = registry.expandAliases(source, ctx.run.global?.settings)
    return appendMdOutput(withItem(env, ''), {
      name: 'quality-signals',
      subdir: '',
      filename: QUALITY_SIGNALS_FILE,
      content: serializeQualitySignals(buildQualitySignals(rows, expandedSource)),
    })
  },
})
