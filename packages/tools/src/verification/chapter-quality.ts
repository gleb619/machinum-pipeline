import {
  MD_OUTPUTS_VARIABLE,
  QUALITY_CHAPTERS_SUBDIR,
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
import matter from 'gray-matter'
import { VERSION } from '../constants.js'
import { DEFAULT_CHAPTERS_URI, resolveChaptersDir } from '../core/chapters-uri.js'
import { compactArrays } from '../core/json-format.js'
import { appendMdOutput } from '../core/md-outputs.js'
import { bodyCharsOf } from '../normalization/chapter-stats.js'
import { readStats, resolveStatsPath } from '../normalization/stats-path.js'
import { resolveTunedStr } from '../resolve-constants.js'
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
 * 01 stores the book-only signals in each chapter's `quality:` frontmatter; phase 03 appends the
 * proper-noun-aware pass and writes `schema/quality.json` from those fields. Paths and the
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

/** A hard signal: any chapter tripping one forces the preprocess branch. */
// constants-allow: typed with a module-local type
const HARD_REASONS: readonly QualityReason[] = ['forbidden', 'structure', 'leaks']

export interface QualitySummary {
  passRate: number
  hard: number[]
}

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
const QUALITY_FIELD_ORDER: readonly (keyof ChapterQualityFields)[] = [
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

function finiteFields(value: unknown): ChapterQualityFields | undefined {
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
  const match = /^(?:\uFEFF)?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown)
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

function fieldsOfRow(row: ChapterQualityFields): ChapterQualityFields {
  const fields: ChapterQualityFields = {}
  for (const key of QUALITY_FIELD_ORDER) {
    const value = row[key]
    if (typeof value === 'number' && Number.isFinite(value)) fields[key] = value
  }
  return fields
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
  /**
   * When set, every member chapter is re-emitted to this subdirectory of the md target. Phase 03
   * passes `normalized`: the quality row is the same frontmatter the stage just updated.
   */
  chaptersSubdir?: string
}

/** Stage B: aggregate the md frontmatter rows, log the verdict and emit `schema/quality.json`. */
export function createWriteQualityTool(options: WriteQualityToolOptions = {}) {
  return defineTool<unknown, unknown>({
    name: 'write-quality',
    version: '1.0.0',
    description:
      'Emits schema/quality.json from the chapter frontmatter and logs the translate/preprocess verdict.',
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
        description: 'batch package of chapter markdown carrying the quality frontmatter',
      }),
      variableArg({
        name: MD_OUTPUTS_VARIABLE,
        type: 'array',
        direction: 'out',
        description: 'md:// write intents carrying `schema/quality.json` (and normalized chapters)',
      }),
    ],
    async invoke(env, ctx) {
      const members = batchMembersOf<unknown>(env) ?? []
      const rows = members.map((member) => {
        const n = Number(member.meta.chapterNum ?? 0)
        const markdown = String(itemOf(member) ?? '')
        const fields = readChapterQualityFields(markdown)
        if (!fields) {
          throw new Error(
            `write-quality: chapter ${n} has no ${QUALITY_FRONTMATTER_KEY}: frontmatter — run the normalization quality stage first`,
          )
        }
        if (fields.bodyChars === undefined || fields.ratioToMean === undefined) {
          throw new Error(
            `write-quality: chapter ${n} is missing bodyChars/ratioToMean — run the normalization quality stage first`,
          )
        }
        return { n, markdown, chapter: chapterQualityFromFields(n, fields) }
      })
      const source =
        options.source ?? resolveTunedStr('QUALITY_SOURCE_URI', QUALITY_SOURCE_URI, env, ctx)
      const expandedSource =
        typeof source === 'function'
          ? source()
          : registry.expandAliases(source, ctx.run.global?.settings)
      const chaptersSubdir =
        options.chaptersSubdir ??
        resolveTunedStr('QUALITY_CHAPTERS_SUBDIR', QUALITY_CHAPTERS_SUBDIR, env, ctx)
      const artifact = buildQuality({
        chapters: rows.map((row) => row.chapter),
        source: expandedSource,
        thresholds: options.thresholds,
      })
      ctx.run.logger.info(
        `quality verdict=${artifact.verdict} passRate=${artifact.summary.passRate} hard=${artifact.summary.hard.length}`,
      )
      let out = appendMdOutput(env, {
        name: 'quality',
        subdir: 'schema',
        filename: 'quality.json',
        content: serializeQuality(artifact),
      })
      if (chaptersSubdir !== undefined) {
        for (const row of rows) {
          out = appendMdOutput(out, {
            name: 'quality-chapter',
            subdir: chaptersSubdir,
            filename: `chapter${row.n}.md`,
            content: row.markdown,
          })
        }
      }
      return out
    },
  })
}

export const writeQuality = createWriteQualityTool()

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
