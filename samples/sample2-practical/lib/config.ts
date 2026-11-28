import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import {
  DEFAULT_MIN_CHAPTER_CHARS,
  type Logger,
  type Settings,
  createConsoleLogger,
  readMtConfigSync,
  registry,
} from '@mt/core'
import {
  type ChapterMap,
  type Glossary,
  type StatsArtifact,
  parseGlossary,
  readChapterMap,
  readStats,
  splitProduced,
} from '@mt/tools'

/**
 * Sample-only path, branch and quality policy.
 *
 * Paths come from the project's mt.json `uris` table, anchored at the project root:
 * `MT_PROJECT_ROOT` when the host (studio/webui) sets it, else `process.cwd()` (CLI semantics).
 * Fixtures repoint those aliases in their own mt.json from a temp cwd instead of overriding env
 * vars.
 */

/** The real book of this sample (mt.json maps the `book2` alias). */
export const BOOK2 = '@book2'

export type Branch = 'translate' | 'preprocess'

export const FORCE_BRANCH_ENV = 'MT_FORCE_BRANCH'

export const MIN_CHAPTER_CHARS_ENV = 'MT_MIN_CHAPTER_CHARS'
export const MIN_CHAPTER_CHARS_SETTING = 'filter.minChapterChars'

/** Project root — `MT_PROJECT_ROOT` when the host sets it, else `process.cwd()` (CLI semantics). */
export function projectRoot(): string {
  return process.env.MT_PROJECT_ROOT ?? process.cwd()
}

/** mt.json `uris`/`settings` (imports merged); re-read per call, no module cache. */
function projectSettings(): Settings {
  const config = readMtConfigSync(projectRoot())
  return { ...config.settings, uris: config.uris }
}

/** Expand an `@alias` chain through the project's mt.json `uris` table. */
export function expandUri(uri: string): string {
  return registry.expandAliases(uri, projectSettings())
}

/**
 * Filesystem path of a project URI: `@alias` expanded through mt.json, then `md://`-style
 * paths anchored at the project root; absolute paths pass through.
 */
export function uriPath(uri: string): string {
  const expanded = expandUri(uri)
  if (!expanded.includes('://')) {
    return isAbsolute(expanded) ? expanded : resolve(projectRoot(), expanded)
  }
  const parsed = registry.parse(expanded)
  const raw = parsed.path || parsed.host
  return isAbsolute(raw) ? raw : resolve(projectRoot(), raw)
}

/** Read root of the quality gate (`@chapters`). */
export function qualityRootPath(): string {
  return uriPath('@chapters')
}

/** Default stats artefact: `<chapters>/schema/stats.json`. */
export function statsPath(): string {
  return join(uriPath('@chapters'), 'schema', 'stats.json')
}

/** Split directory URI for the given root. */
export function splitUriFor(rootUri = '@chapters'): string {
  return `md://${join(uriPath(rootUri), 'split')}`
}

/** Reads the chapter map of the split stage. */
export function chapterMap(): ChapterMap | undefined {
  return readChapterMap(join(qualityRootPath(), 'schema', 'chapter-map.json'))
}

/** True when the split stage wrote renumbered parts. */
export function hasSplit(): boolean {
  return splitProduced(chapterMap())
}

export function readStatsArtifact(): StatsArtifact {
  return readStats(statsPath())
}

/** Forced branch, or `undefined` when unset/invalid. */
export function forcedBranch(env: NodeJS.ProcessEnv = process.env): Branch | undefined {
  const value = env[FORCE_BRANCH_ENV]?.trim()
  return value === 'translate' || value === 'preprocess' ? value : undefined
}

/**
 * Fail fast on a bad threshold, matching how the engine treats an invalid `MT_BATCH_SIZE`:
 * a present but non-numeric or non-positive value is an error, never a silent fallback.
 */
function parseMinChapterChars(raw: unknown, source: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${source} must be a positive integer, got ${JSON.stringify(String(raw))}`)
  }
  return value
}

/**
 * `filter://min-length` threshold for the filtering phase, highest priority first:
 * env `MT_MIN_CHAPTER_CHARS` → mt.json `filter.minChapterChars` → `DEFAULT_MIN_CHAPTER_CHARS`.
 */
export function minChapterChars(env: NodeJS.ProcessEnv = process.env): number {
  const fromEnv = env[MIN_CHAPTER_CHARS_ENV]?.trim()
  if (fromEnv) return parseMinChapterChars(fromEnv, `env ${MIN_CHAPTER_CHARS_ENV}`)
  const fromSettings = projectSettings()[MIN_CHAPTER_CHARS_SETTING]
  if (fromSettings !== undefined && fromSettings !== null && fromSettings !== '') {
    return parseMinChapterChars(fromSettings, `mt.json setting ${MIN_CHAPTER_CHARS_SETTING}`)
  }
  return DEFAULT_MIN_CHAPTER_CHARS
}

/**
 * Reads the gate verdict. A missing/unreadable artefact is the identity case: return
 * `undefined` and say so once (the stage simply has not run yet).
 */
export function qualityVerdict(logger: Logger): Branch | undefined {
  const file = join(qualityRootPath(), 'schema', 'quality.json')
  if (!existsSync(file)) {
    logger.warn(`quality: ${file} quality.json missing — using the book source`)
    return undefined
  }
  try {
    const artifact = JSON.parse(readFileSync(file, 'utf-8')) as { verdict?: unknown }
    return artifact.verdict === 'preprocess' ? 'preprocess' : 'translate'
  } catch {
    logger.warn(`quality: ${file} quality.json is not valid JSON — using the book source`)
    return undefined
  }
}

export function bookUri(): string {
  return expandUri(BOOK2)
}

/** Source of the quality/preprocess stages: split parts when produced, else the book. */
export function qualitySourceUri(): string {
  return hasSplit() ? splitUriFor() : bookUri()
}

/**
 * Source of the translation stage, decided by the quality gate:
 * forced branch -> missing/invalid quality -> preprocess clean -> split/book.
 */
export function bookSource(logger: Logger = createConsoleLogger()): string {
  const forced = forcedBranch()
  if (forced === 'preprocess') return 'md://./chapters/clean'
  if (forced === 'translate') return hasSplit() ? splitUriFor() : bookUri()

  const verdict = qualityVerdict(logger)
  if (verdict === undefined) return bookUri()
  if (verdict === 'preprocess') return 'md://./chapters/clean'
  return hasSplit() ? splitUriFor() : bookUri()
}

/** `stats.json` ratios for the quality artefact. */
export function readRatioToMean(): Map<number, number> {
  const file = join(qualityRootPath(), 'schema', 'stats.json')
  if (!existsSync(file)) {
    throw new Error(`quality: ${file} missing — run runner:stats first`)
  }
  const stats = JSON.parse(readFileSync(file, 'utf-8')) as {
    chapters: { n: number; ratioToMean: number }[]
  }
  return new Map(stats.chapters.map((chapter) => [chapter.n, chapter.ratioToMean]))
}

/** Proper-noun corpus of the quality gate. */
export function properNounSources(): {
  entities: string
  glossary: string
  names: string
} {
  return {
    entities: join(uriPath('@chapters'), 'schema', 'entities.json'),
    glossary: join(uriPath('@chapters'), 'glossary.json'),
    names: join(uriPath('@chapters'), 'names.json'),
  }
}

/**
 * Gender source of the preprocess prompt: the project's `chapters/glossary.json`. Read lazily
 * and leniently — the glossary stage may not have run yet, and a typo pass is still worth doing
 * without pins, so a missing or malformed file means "no pins", never an error.
 */
export function readPreprocessGlossary(): Glossary {
  const file = properNounSources().glossary
  if (!existsSync(file)) return { terms: [] }
  return parseGlossary(readFileSync(file, 'utf-8')) ?? { terms: [] }
}

/**
 * Chapter-source equivalent of a markdown URI: the aliases with a dedicated chapter
 * source, and a generic `md://` -> `chapter://` mapping. Anything else passes through.
 */
export function chapterSourceOf(uri: string): string {
  if (uri === '@en' || uri === 'md://./chapters/en') return '@en-chapters'
  if (uri === '@ru' || uri === 'md://./chapters/ru') return '@ru-chapters'
  if (uri.startsWith('chapter://')) return uri
  if (uri.startsWith('md://')) return `chapter://${uri.slice('md://'.length)}`
  return uri
}

/** Chapter-typed source of the translation stage (same quality gate as `bookSource`). */
export function bookChapterSource(logger: Logger = createConsoleLogger()): string {
  return chapterSourceOf(bookSource(logger))
}

/** Chapter-typed source of the quality/preprocess stage. */
export function qualityChapterSource(): string {
  return chapterSourceOf(qualitySourceUri())
}

export { chapterNumberOf } from '@mt/tools'
