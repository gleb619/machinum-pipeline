import {
  MD_OUTPUTS_VARIABLE,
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
} from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { compactArrays } from '../core/json-format.js'
import { appendMdOutput } from '../core/md-outputs.js'
import {
  type ChapterQuality,
  THRESHOLDS,
  analyzeChapter,
  reasonsOf,
  round2,
} from './chapter-signals.js'
import type { QualityReason, QualityThresholds } from './chapter-signals.js'

/**
 * Offline quality gate behind the translate/preprocess branch.
 *
 * Every signal is offline and runs on the English source; no LLM is resolved or called. The
 * stage writes a `schema/quality.json` artefact and the consumer reads it; paths and the
 * proper-noun corpus are the caller's policy, not this module's.
 *
 * The measurement itself (thresholds, proper nouns, the per-signal stages) lives in
 * `chapter-signals.ts`; this module aggregates the rows and owns the two tools. The re-exports
 * below keep this module's public surface unchanged for the `@mt/tools` barrel.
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
  quotePct,
} from './chapter-signals.js'
export type {
  ChapterQuality,
  ChapterSignals,
  ProperNounSources,
  QualityReason,
  QualityThresholds,
} from './chapter-signals.js'

/** A hard signal: any chapter tripping one forces the preprocess branch. */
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

/** Variable carrying one chapter's measured row between the two glue stages. */
export const VAR_CHAPTER_QUALITY = 'chapterQuality'

const VERSION = 1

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
 * `input.ratioToMean` is read (and a stats artefact is therefore a hard prerequisite for the
 * write tool) but deliberately never reaches `pass`/`reasons`: a chapter larger than 1.5x the
 * mean is informational, not bad.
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

/** Stage A: measure one batch member and stash its row on the envelope. */
export function createCollectChapterQuality(options: { names?: () => ReadonlySet<string> } = {}) {
  // Memo per project context: lazy corpus, dropped with the project.
  const namesByProject = new WeakMap<object, ReadonlySet<string>>()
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
        description: 'measured chapter row (signals + pass/reasons)',
      }),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext) {
      const n = Number(env.meta.chapterNum ?? 0)
      const names = options.names
        ? namesOfProject(namesByProject, ctx.run.global, options.names)
        : undefined
      const signals = await analyzeChapter(itemOf(env), names, ctx)
      return setVariable(env, VAR_CHAPTER_QUALITY, { n, ...signals } satisfies ChapterQuality)
    },
  })
}

/** Stage A with no project-specific proper-noun corpus. */
export const collectChapterQuality = createCollectChapterQuality()

export interface WriteQualityToolOptions {
  /** Analysed source URI recorded in the artefact. */
  source: () => string
  /** `stats.json` ratios; read lazily so the stats stage may run first. */
  ratioToMean: () => Map<number, number>
  /** Overrides for the recorded thresholds; reasons are recomputed from the signals. */
  thresholds?: Partial<QualityThresholds>
}

/** Stage B: aggregate the rows, log the verdict and emit `schema/quality.json`. */
export function createWriteQualityTool(options: WriteQualityToolOptions) {
  return defineTool<unknown, unknown>({
    name: 'write-quality',
    version: '1.0.0',
    description:
      'Emits schema/quality.json from the measured chapter rows and logs the translate/preprocess verdict.',
    annotations: [
      tool('TL267', {
        name: 'write-quality',
        description: 'Aggregates chapter quality rows and records the branch verdict.',
        refs: ['UC057'],
      }),
      category(['analyzer']),
    ],
    args: [
      variableArg({
        name: VAR_CHAPTER_QUALITY,
        type: 'object',
        description: 'per-member measured chapter row collected by collect-chapter-quality',
      }),
      variableArg({
        name: MD_OUTPUTS_VARIABLE,
        type: 'array',
        direction: 'out',
        description: 'md:// write intent carrying `schema/quality.json`',
      }),
    ],
    async invoke(env, ctx) {
      const members = batchMembersOf<unknown>(env) ?? []
      const chapters = members
        .map((member) => getVariable<ChapterQuality>(member, VAR_CHAPTER_QUALITY))
        .filter((chapter): chapter is ChapterQuality => chapter !== undefined)
      const artifact = buildQuality({
        chapters,
        source: options.source(),
        ratioToMean: options.ratioToMean(),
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
