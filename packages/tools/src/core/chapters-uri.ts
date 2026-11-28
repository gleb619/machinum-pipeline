import { isAbsolute, resolve } from 'node:path'
import { registry } from '@mt/core'
import type { ToolContext } from '@mt/core'

/**
 * Chapter-directory options shared by the chapter tools.
 *
 * `chaptersDir` is an explicit filesystem path and always wins. Otherwise `chaptersUri` is
 * expanded through the project's `uris` table (`mt.json`) and code-registered aliases, parsed
 * and anchored at `project.root` — the same resolution the waypoints use.
 */
export interface ChaptersDirOptions {
  /** Explicit directory; wins over `chaptersUri`. */
  chaptersDir?: string
  /** Directory URI/alias; default {@link DEFAULT_CHAPTERS_URI}. */
  chaptersUri?: string
}

/** Default chapter-directory alias. */
export const DEFAULT_CHAPTERS_URI = '@chapters'

const URI_WITH_SCHEME = /^[a-zA-Z][a-zA-Z0-9+\-.]*:\/\//

/**
 * Resolve the chapter directory at invoke time: `chaptersDir` wins, else expand
 * `chaptersUri` (default `@chapters`) and anchor a relative path at `project.root`.
 */
export function resolveChaptersDir(ctx: ToolContext, options: ChaptersDirOptions = {}): string {
  if (options.chaptersDir !== undefined) return options.chaptersDir
  const uri = options.chaptersUri ?? DEFAULT_CHAPTERS_URI
  const settings = ctx.run.global?.settings
  let expanded: string
  try {
    expanded = registry.expandAliases(uri, settings)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `cannot resolve chapters URI '${uri}': ${reason} Define "uris": { "chapters": "md://./chapters" } in mt.json, or pass chaptersDir to the tool.`,
    )
  }
  const projectRoot = ctx.run.global?.project?.root || process.cwd()
  if (!URI_WITH_SCHEME.test(expanded)) return resolve(projectRoot, expanded)
  const parsed = registry.parse(expanded)
  const path = parsed.path || parsed.host
  return isAbsolute(path) ? path : resolve(projectRoot, path)
}
