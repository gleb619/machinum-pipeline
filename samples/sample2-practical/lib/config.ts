import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { DEFAULT_MIN_CHAPTER_CHARS, type Settings, readMtConfigSync, registry } from '@mt/core'
import { type Glossary, type StatsArtifact, parseGlossary, readStats } from '@mt/tools'

/**
 * Sample-only path and artefact policy.
 *
 * Paths come from the project's mt.json `uris` table, anchored at the project root:
 * `MT_PROJECT_ROOT` when the host (studio/webui) sets it, else `process.cwd()` (CLI semantics).
 * Fixtures repoint those aliases in their own mt.json from a temp cwd instead of overriding env
 * vars.
 *
 * Which chapter corpus a stage reads is not decided here any more: every pipeline names a
 * literal mt.json alias (`@normalized` for the canonical book, `@clean` for the preprocess
 * output), so the branch stays data (`schema/quality.json`) read by `filter://gate/preprocess`
 * and never a source switch.
 */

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

export function readStatsArtifact(): StatsArtifact {
  return readStats(statsPath())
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

export { chapterNumberOf } from '@mt/tools'
