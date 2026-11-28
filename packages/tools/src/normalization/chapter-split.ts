import { existsSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { splitTargetChars } from '@mt/common'
import {
  batchMembersOf,
  category,
  defineStage,
  defineTool,
  getVariable,
  hasSeparators,
  itemArg,
  joinChunks,
  metaArg,
  parseChunks,
  registry,
  setVariable,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, Stage, ToolContext } from '@mt/core'
import { appendMdOutput } from '../core/md-outputs.js'
import { toolStageChain } from '../core/stage-chain.js'
import type { StatsArtifact } from './chapter-stats.js'
import { createSeriesSplitTool } from './text-splitter.js'
import { resolveTranslateBudget } from './translation-stage/config.js'

/**
 * Split oversized chapters and give every part a stable book-wide sequential id.
 *
 * The series splitter keeps the source chapter number on every part. The aggregation stage
 * renumbers the whole book 1..N and records the mapping in `schema/chapter-map.json`.
 * Identity case: when nothing is oversized no chapter files are written and downstream keeps
 * reading the source directory.
 */

export function readStats(path: string): StatsArtifact {
  const stats = JSON.parse(readFileSync(path, 'utf-8')) as StatsArtifact
  if (!Number.isFinite(stats.book?.threshold)) {
    throw new Error(`split: ${path} has no numeric book.threshold - run the stats stage first`)
  }
  return stats
}

export interface ChapterMapEntry {
  /** Chapter number in the source book. */
  orig: number
  /** 1-based part index within the source chapter. */
  part: number
  /** Number of parts the source chapter was split into (1 for an unsplit chapter). */
  of: number
}

/** `{ "<id>": { orig, part, of } }`, serialized in ascending id order. */
export type ChapterMap = Record<string, ChapterMapEntry>

/** One source chapter after the series splitter ran on it (1 part when it stayed whole). */
export interface SplitUnit {
  orig: number
  /** H1 of the source chapter, e.g. `Chapter 3: Salt Row`. */
  title: string
  parts: string[]
}

export interface SplitPlan {
  map: ChapterMap
  /** Renumbered chapter markdown, empty when nothing was split. */
  files: { id: number; markdown: string }[]
  split: boolean
}

function headingOf(markdown: string): string {
  return /^#[ \t]+(.+)$/m.exec(markdown)?.[1]?.trim() ?? ''
}

/** `Chapter 3: Salt Row` -> `Salt Row`; a heading without the prefix is kept verbatim. */
export function baseTitleOf(title: string): string {
  const stripped = title.replace(/^Chapter\s+\d+\s*[:.\-–—]?\s*/i, '').trim()
  return stripped || title
}

export function partTitleOf(base: string, id: number, part: number, of: number): string {
  return `Chapter ${id}: ${base}${of > 1 ? ` (part ${part}/${of})` : ''}`
}

/** Replace the H1 (the only heading a chapter document carries) with a renumbered title. */
export function rewriteHeading(markdown: string, title: string): string {
  if (!/^#[ \t]+[^\r\n]*/m.test(markdown)) {
    throw new Error('split: cannot renumber a chapter without an H1 heading')
  }
  return markdown.replace(/^#[ \t]+[^\r\n]*/m, `# ${title}`)
}

/**
 * Renumber the book id-sequentially in source order. Parts of one source chapter keep a
 * contiguous id range; the map round-trips (`orig` + `part`/`of` reconstructs the original
 * numbering). No timestamps, no randomness: the same units serialize byte-identically.
 */
export function planSplit(units: readonly SplitUnit[]): SplitPlan {
  const ordered = [...units].sort((left, right) => left.orig - right.orig)
  const map: ChapterMap = {}
  const files: { id: number; markdown: string }[] = []
  const split = ordered.some((unit) => unit.parts.length > 1)
  let id = 0

  for (const unit of ordered) {
    const of = unit.parts.length
    const base = baseTitleOf(unit.title)
    for (let index = 0; index < of; index++) {
      id += 1
      map[String(id)] = { orig: unit.orig, part: index + 1, of }
      if (!split) continue
      const part = unit.parts[index] ?? ''
      files.push({ id, markdown: rewriteHeading(part, partTitleOf(base, id, index + 1, of)) })
    }
  }

  return { map, files, split }
}

export function serializeChapterMap(map: ChapterMap): string {
  return `${JSON.stringify(map, null, 2)}\n`
}

/** Variable carrying one chapter's {@link SplitUnit} to the aggregation stage. */
export const VAR_SPLIT_UNIT = 'splitUnit'

export interface SplitChapterToolOptions {
  /**
   * Explicit stats artefact path or thunk, resolved lazily at the first invoke. Highest
   * precedence; unchanged escape hatch when the project aliases cannot express the location.
   */
  statsPath?: string | (() => string)
  /**
   * Directory URI holding the stats artefact; default `@schema`. Expanded through the
   * project's mt.json `uris` table (and code-registered aliases) before path resolution.
   */
  statsUri?: string
  /** File name appended inside the resolved directory; default `stats.json`. */
  statsFile?: string
}

const DEFAULT_STATS_URI = '@schema'
const DEFAULT_STATS_FILE = 'stats.json'
const URI_WITH_SCHEME = /^[a-zA-Z][a-zA-Z0-9+\-.]*:\/\//

/** Use the resolved path as the file itself when it already names the stats artefact. */
function withStatsFile(dir: string, statsFile: string): string {
  const name = basename(dir)
  return name === statsFile || name.endsWith('.json') ? dir : join(dir, statsFile)
}

/**
 * Resolve the stats file from a directory URI: expand `@alias` through mt.json `uris`, parse
 * the scheme, anchor the path at `project.root` and append the stats file name. Plain
 * absolute/relative paths are anchored the same way.
 */
function resolveStatsUri(statsUri: string, statsFile: string, ctx: ToolContext): string {
  const settings = ctx.run.global.settings
  let expanded: string
  try {
    expanded = registry.expandAliases(statsUri, settings)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `split-chapter: cannot resolve stats URI '${statsUri}': ${reason} Define "uris": { "schema": "md://./chapters/schema" } in mt.json, or pass statsUri / statsPath to createSplitChapterTool().`,
    )
  }
  const projectRoot = ctx.run.global.project?.root || process.cwd()
  const dir = URI_WITH_SCHEME.test(expanded)
    ? resolve(projectRoot, registry.parse(expanded).path)
    : resolve(projectRoot, expanded)
  return withStatsFile(dir, statsFile)
}

function resolveStatsPath(options: SplitChapterToolOptions, ctx: ToolContext): string {
  if (options.statsPath !== undefined) {
    return typeof options.statsPath === 'function' ? options.statsPath() : options.statsPath
  }
  return resolveStatsUri(
    options.statsUri ?? DEFAULT_STATS_URI,
    options.statsFile ?? DEFAULT_STATS_FILE,
    ctx,
  )
}

/** Chapter identity read from the envelope, before the series splitter runs. */
interface SplitChapterHead {
  env: Exchange<string>
  orig: number
  title: string
}
interface SplitChapterParts extends SplitChapterHead {
  parts: string[]
}

/**
 * Per-chapter stage: run the series splitter pinned to the book threshold and record
 * `{ orig, title, parts }`. The chain names the three phases: `detect` (chapter number and
 * H1), `split` (stats-pinned series split), `record` (the {@link SplitUnit} variable).
 */
export function createSplitChapterTool(options: SplitChapterToolOptions = {}) {
  let cachedSplitter: ReturnType<typeof createSeriesSplitTool> | undefined
  const splitter = (ctx: ToolContext): ReturnType<typeof createSeriesSplitTool> => {
    cachedSplitter ??= createSeriesSplitTool({
      targetChars: splitTargetChars(readStats(resolveStatsPath(options, ctx)).book.threshold),
    })
    return cachedSplitter
  }

  const stages: [
    Stage<Exchange<string>, SplitChapterHead, ToolContext>,
    Stage<SplitChapterHead, SplitChapterParts, ToolContext>,
    Stage<SplitChapterParts, Exchange<string[]>, ToolContext>,
  ] = [
    defineStage<Exchange<string>, SplitChapterHead, ToolContext>('detect', (env) => ({
      env,
      orig: Number(env.meta.chapterNum ?? 0),
      title: headingOf(env.item),
    })),
    defineStage<SplitChapterHead, SplitChapterParts, ToolContext>('split', async (s, ctx) => ({
      ...s,
      parts: (await splitter(ctx).invoke(s.env, ctx)).item.map(String),
    })),
    defineStage<SplitChapterParts, Exchange<string[]>, ToolContext>('record', (s) =>
      setVariable(withItem(s.env, s.parts), VAR_SPLIT_UNIT, {
        orig: s.orig,
        title: s.title,
        parts: s.parts,
      }),
    ),
  ]

  return defineTool<string, string[]>({
    name: 'split-chapter',
    version: '1.0.0',
    description:
      'Splits a chapter larger than the book threshold into series parts and records the split unit.',
    args: [
      itemArg({ type: 'string', description: 'chapter markdown text' }),
      metaArg({
        name: 'chapterNum',
        type: 'number',
        required: false,
        default: '0',
        description: 'source chapter number recorded in the split unit',
      }),
      variableArg({
        name: 'splitUnit',
        type: 'object',
        direction: 'out',
        description: '{ orig, title, parts } split unit read by write-split-outputs',
      }),
    ],
    annotations: [
      tool('TL264', {
        name: 'split-chapter',
        description: 'Splits one oversized chapter into series parts.',
        refs: ['UC056'],
      }),
      category(['splitter']),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string[]>> {
      const chain = toolStageChain<Exchange<string>, Exchange<string[]>, ToolContext>(
        'split-chapter',
        ctx,
        env.id,
        ...stages,
      )
      return chain(env, ctx)
    },
  })
}

/** Batch envelope plus the split units collected from its members. */
interface SplitUnits {
  env: Exchange<unknown>
  units: SplitUnit[]
}
interface SplitPlanned extends SplitUnits {
  plan: SplitPlan
}

/**
 * Aggregation stage: renumber the book and emit `schema/chapter-map.json` (plus
 * `split/chapter<id>.md` only when at least one chapter was split). Chain phases:
 * `collect` (units from the batch members), `plan` (renumber), `emit` (write intents).
 */
const writeSplitStages: [
  Stage<Exchange<unknown>, SplitUnits, ToolContext>,
  Stage<SplitUnits, SplitPlanned, ToolContext>,
  Stage<SplitPlanned, Exchange<unknown>, ToolContext>,
] = [
  defineStage<Exchange<unknown>, SplitUnits, ToolContext>('collect', (env) => {
    const members = batchMembersOf<unknown>(env) ?? []
    const units = members
      .map((member) => getVariable<SplitUnit>(member, VAR_SPLIT_UNIT))
      .filter((unit): unit is SplitUnit => unit !== undefined)
    if (units.length === 0) {
      throw new Error(
        'write-split-outputs: no chapter units in the batch (split stage did not run)',
      )
    }
    return { env, units }
  }),
  defineStage<SplitUnits, SplitPlanned, ToolContext>('plan', (s) => ({
    ...s,
    plan: planSplit(s.units),
  })),
  defineStage<SplitPlanned, Exchange<unknown>, ToolContext>('emit', (s) => {
    let out = withItem(s.env, '')
    if (s.plan.split) {
      for (const file of s.plan.files) {
        out = appendMdOutput(out, {
          name: 'split-chapter',
          subdir: 'split',
          filename: `chapter${file.id}.md`,
          content: file.markdown,
        })
      }
    }
    return appendMdOutput(out, {
      name: 'chapter-map',
      subdir: 'schema',
      filename: 'chapter-map.json',
      content: serializeChapterMap(s.plan.map),
    })
  }),
]

export const writeSplitOutputs = defineTool<unknown, unknown>({
  name: 'write-split-outputs',
  version: '1.0.0',
  description:
    'Renumbers the book sequentially and emits chapter-map.json; emits split/chapter<id>.md when a chapter was split.',
  args: [
    variableArg({
      name: 'splitUnit',
      type: 'object',
      direction: 'in',
      description: '{ orig, title, parts } split unit of every batch member',
    }),
    variableArg({
      name: 'mdOutputs',
      type: 'array',
      direction: 'out',
      description: 'chapter-map.json (and split/chapter<id>.md when split) md output intents',
    }),
  ],
  annotations: [
    tool('TL265', {
      name: 'write-split-outputs',
      description: 'Renumbers split chapters and emits the book chapter map.',
      refs: ['UC056'],
    }),
    category(['serializer']),
  ],
  async invoke(env, ctx) {
    const chain = toolStageChain<Exchange<unknown>, Exchange<unknown>, ToolContext>(
      'write-split-outputs',
      ctx,
      env.id,
      ...writeSplitStages,
    )
    return chain(env, ctx)
  },
})

/** Reads a `chapter-map.json` file; `undefined` when absent or invalid. */
export function readChapterMap(path: string): ChapterMap | undefined {
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as ChapterMap
  } catch {
    return undefined
  }
}

/** True when the split stage wrote renumbered parts (any source chapter became >1 part). */
export function splitProduced(map: ChapterMap | undefined): boolean {
  if (!map) return false
  return Object.values(map).some((entry) => entry.of > 1)
}

// ---------------------------------------------------------------------------
// Chapter chunk fixator (--- flow): write budget-sized chunks back into the chapter body
// ---------------------------------------------------------------------------

/**
 * Splits `markdown` into paragraph-aligned parts of at most `partChars` chars, losslessly:
 * `parts.join('') === markdown`, so the translated parts reassemble into the exact line
 * structure of the source (the line-parity gate compares empty-line positions). A single
 * paragraph over the ceiling is hard-split at line boundaries (newlines kept); a single line
 * over the ceiling is hard-split at the ceiling.
 */
export function splitChapterToParts(markdown: string, partChars: number): string[] {
  if (!Number.isInteger(partChars) || partChars < 1) {
    throw new Error(`chapter-part-splitter: partChars must be a positive integer, got ${partChars}`)
  }
  if (markdown === '') return ['']

  // Lossless segments: a paragraph plus the blank-line run that follows it.
  const pieces = markdown.split(/(\n{2,})/)
  const segments: string[] = []
  for (let i = 0; i < pieces.length; i += 2) {
    const text = pieces[i] ?? ''
    const separator = pieces[i + 1] ?? ''
    if (text === '' && separator === '') continue
    segments.push(text + separator)
  }

  // Hard-split segments over the ceiling at line boundaries (newline stays at the line end).
  const units: string[] = []
  for (const segment of segments) {
    if (segment.length <= partChars) {
      units.push(segment)
      continue
    }
    const lines = segment.match(/[^\n]*\n|[^\n]+$/g) ?? []
    let current = ''
    for (const line of lines) {
      if (current !== '' && current.length + line.length > partChars) {
        units.push(current)
        current = ''
      }
      if (line.length > partChars) {
        if (current !== '') {
          units.push(current)
          current = ''
        }
        for (let i = 0; i < line.length; i += partChars) {
          units.push(line.slice(i, i + partChars))
        }
        continue
      }
      current += line
    }
    if (current !== '') units.push(current)
  }

  // Greedy packing: whole units per part, source order.
  const parts: string[] = []
  let current = ''
  for (const unit of units) {
    if (current !== '' && current.length + unit.length > partChars) {
      parts.push(current)
      current = ''
    }
    current += unit
  }
  if (current !== '') parts.push(current)
  return parts.length > 0 ? parts : ['']
}

export interface ChapterPartSplitterOptions {
  /**
   * Hard ceiling of one chunk in chars (`TranslateBudget.partChars`, §4 of
   * docs/plans/translation-slots-chunks.md). Chunks are paragraph-aligned; a single paragraph
   * larger than the ceiling is hard-split at line boundaries. Absent: resolved per invoke from
   * `translate.budget.*` (settings > env > default), so a pipeline wires no number and the
   * operator's budget drives the sizing.
   */
  partChars?: number
}

export interface ChapterFrontmatterParts {
  /** Raw frontmatter block including the closing `---` and its line ending; `''` when absent. */
  frontmatter: string
  /** Document body after the frontmatter. */
  body: string
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/

/**
 * Split a chapter document into its YAML frontmatter and body. The frontmatter `---` fences
 * must never be mistaken for chunk separators, so callers chunk only the returned body.
 */
export function splitChapterFrontmatter(markdown: string): ChapterFrontmatterParts {
  const match = FRONTMATTER.exec(markdown)
  if (match === null) return { frontmatter: '', body: markdown }
  return { frontmatter: match[0], body: markdown.slice(match[0].length) }
}

/** Chapter document with its frontmatter separated from the body. */
interface ChapterBody {
  env: Exchange<string>
  frontmatter: string
  body: string
}
interface ChapterChunks extends ChapterBody {
  /** Fixator parts of the body (`parseChunks` reuse or `splitChapterToParts` output). */
  parts: string[]
  /** True when the body already carried `---` separators and was reused as-is. */
  reused: boolean
}

/**
 * Chunk-flow fixator: writes the chapter's budget-sized parts back into its body as
 * `---`-separated chunks, so the next run reuses the same boundaries instead of re-splitting.
 *
 * - Frontmatter is preserved verbatim and never parsed for separators.
 * - A body that already has separator lines is reused as-is (`parseChunks`).
 * - Otherwise the body is split at paragraph boundaries with `splitChapterToParts`; the H1 stays
 *   on chunk 0 because the heading is part of the body.
 * - Output is one chapter envelope (no `items`) with `meta.chunkCount`; a second run is
 *   byte-identical because `parseChunks` + `joinChunks` are inverse on canonical chunk text.
 * Chain phases: `frontmatter` (separate the YAML block), `parts` (reuse separators or split at
 * the resolved budget), `emit` (chunk count, log line, reassembled body).
 */
export function createChapterPartSplitter(options: ChapterPartSplitterOptions = {}) {
  const stages: [
    Stage<Exchange<string>, ChapterBody, ToolContext>,
    Stage<ChapterBody, ChapterChunks, ToolContext>,
    Stage<ChapterChunks, Exchange<string>, ToolContext>,
  ] = [
    defineStage<Exchange<string>, ChapterBody, ToolContext>('frontmatter', (env) => {
      const { frontmatter, body } = splitChapterFrontmatter(env.item)
      return { env, frontmatter, body }
    }),
    defineStage<ChapterBody, ChapterChunks, ToolContext>('parts', (s, ctx) => {
      const reused = hasSeparators(s.body, '---')
      if (reused) return { ...s, parts: parseChunks(s.body, '---'), reused }
      const resolved = options.partChars ?? resolveTranslateBudget(ctx).partChars
      const partChars = Math.floor(resolved)
      if (!Number.isInteger(partChars) || partChars < 1) {
        throw new Error(
          `chapter-part-splitter: partChars must be a positive integer, got ${JSON.stringify(resolved)}`,
        )
      }
      return { ...s, parts: splitChapterToParts(s.body, partChars), reused }
    }),
    defineStage<ChapterChunks, Exchange<string>, ToolContext>('emit', (s, ctx) => {
      const chunkCount = s.parts.filter((part) => part.trim().length > 0).length
      const chapterNum =
        typeof s.env.meta.chapterNum === 'number'
          ? s.env.meta.chapterNum
          : Number(s.env.meta.chapterNum ?? 0)
      ctx.run.logger.info(`[chunk] chapter=${chapterNum} parts=${chunkCount} reused=${s.reused}`)
      return {
        ...withItem(s.env, `${s.frontmatter}${joinChunks(s.parts, '---')}`),
        meta: { ...s.env.meta, chapterNum, chunkCount },
      }
    }),
  ]

  return defineTool<string, string>({
    name: 'chapter-part-splitter',
    version: '2.0.0',
    description:
      'Fixates one chapter body into --- separated chunks that fit the translate budget; reuses existing separators.',
    args: [
      itemArg({
        type: 'string',
        description: 'chapter markdown; output reassembles the body with --- separated chunks',
      }),
      metaArg({
        name: 'chapterNum',
        type: 'number',
        required: false,
        description: 'chapter number, preserved and used for the log line',
      }),
      metaArg({
        name: 'chunkCount',
        type: 'number',
        description: 'written: number of non-empty chunks in the fixated body',
      }),
    ],
    annotations: [
      tool('TL283', {
        name: 'chapter-part-splitter',
        description: 'Fixates a chapter body into --- separated budget-sized chunks.',
        refs: ['UC056'],
      }),
      category(['splitter']),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string>> {
      const chain = toolStageChain<Exchange<string>, Exchange<string>, ToolContext>(
        'chapter-part-splitter',
        ctx,
        env.id,
        ...stages,
      )
      return chain(env, ctx)
    },
  })
}
