import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { type Settings, readMtConfigSync, registry } from '@mt/core'
import { type Glossary, parseGlossary } from '@mt/tools'

/**
 * Sample-only path and artefact policy.
 *
 * Paths come from the project's mt.json `uris` table, anchored at the project root:
 * `MT_PROJECT_ROOT` when the host (studio/webui) sets it, else `process.cwd()` (CLI semantics).
 * Fixtures repoint those aliases in their own mt.json from a temp cwd instead of overriding env
 * vars.
 *
 * Which chapter corpus a stage reads is not decided here any more: every pipeline names a
 * literal mt.json alias (`@normalized` for the canonical book, `@prepared` for the working
 * copy), so the branch stays data (`schema/quality.json`) read by `filter://gate/preprocess`
 * and never a source switch.
 */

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
