import { readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { registry } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { DEFAULT_STATS_FILE, DEFAULT_STATS_URI, URI_WITH_SCHEME } from '../constants.js'
import type { StatsArtifact } from './chapter-stats.js'

/** Stats artefact location options shared by the split and quality tools. */
export interface StatsPathOptions {
  /** Explicit artefact path or lazy thunk; highest precedence. */
  statsPath?: string | (() => string)
  /** Directory URI holding the artefact; default `@schema`. */
  statsUri?: string
  /** File name appended inside the resolved directory; default `stats.json`. */
  statsFile?: string
}

/** Read the stats artefact and require its numeric book threshold. */
export function readStats(path: string, owner = 'split'): StatsArtifact {
  const stats = JSON.parse(readFileSync(path, 'utf-8')) as StatsArtifact
  if (!Number.isFinite(stats.book?.threshold)) {
    throw new Error(`${owner}: ${path} has no numeric book.threshold - run the stats stage first`)
  }
  return stats
}

function withStatsFile(dir: string, statsFile: string): string {
  const name = basename(dir)
  return name === statsFile || name.endsWith('.json') ? dir : join(dir, statsFile)
}

function resolveStatsUri(
  statsUri: string,
  statsFile: string,
  ctx: ToolContext,
  owner: string,
): string {
  let expanded: string
  try {
    expanded = registry.expandAliases(statsUri, ctx.run.global.settings)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `${owner}: cannot resolve stats URI '${statsUri}': ${reason} Define "uris": { "schema": "md://./chapters/schema" } in mt.json, or pass statsUri / statsPath.`,
    )
  }
  const projectRoot = ctx.run.global.project?.root || process.cwd()
  const parsed = URI_WITH_SCHEME.test(expanded) ? registry.parse(expanded) : undefined
  const target = parsed === undefined ? expanded : parsed.path || parsed.host
  return withStatsFile(resolve(projectRoot, target), statsFile)
}

/** Directory URI plus file name of any JSON side artefact. */
export interface JsonArtifactPathOptions {
  /** Explicit artefact path or lazy thunk; highest precedence. */
  artifactPath?: string | (() => string)
  /** Directory URI holding the artefact. */
  artifactUri: string
  /** File name appended inside the resolved directory. */
  artifactFile: string
}

/**
 * Resolve a JSON side artefact path: `artifactPath` wins; otherwise `artifactUri` expands
 * through the project's `uris` table, anchors at `project.root`, and gets `artifactFile`
 * appended unless the path already names it or a `.json` file.
 */
export function resolveJsonArtifactPath(
  options: JsonArtifactPathOptions,
  ctx: ToolContext,
  owner = 'artifact',
): string {
  if (options.artifactPath !== undefined) {
    return typeof options.artifactPath === 'function'
      ? options.artifactPath()
      : options.artifactPath
  }
  return resolveStatsUri(options.artifactUri, options.artifactFile, ctx, owner)
}

/**
 * Resolve the stats artefact path: `statsPath` wins; otherwise `statsUri` (default `@schema`)
 * expands through the project's `uris` table, anchors at `project.root`, and gets `statsFile`
 * appended unless the path already names it or a `.json` file.
 */
export function resolveStatsPath(
  options: StatsPathOptions,
  ctx: ToolContext,
  owner = 'stats',
): string {
  return resolveJsonArtifactPath(
    {
      ...(options.statsPath === undefined ? {} : { artifactPath: options.statsPath }),
      artifactUri: options.statsUri ?? DEFAULT_STATS_URI,
      artifactFile: options.statsFile ?? DEFAULT_STATS_FILE,
    },
    ctx,
    owner,
  )
}
