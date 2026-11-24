import { stat } from 'node:fs/promises'
import { readMtConfig } from '@mt/core'
import { getQuery, setResponseStatus } from 'h3'
import type { H3Event } from 'h3'
import { PathOutsideRootError, resolveInsideRoot } from './resolve-inside-root.js'
import { serveRootOf } from './sync-root.js'

/** A whitelisted `mt.json -> pipelines` entry resolved against the served project root. */
export interface DeclaredPipeline {
  projectRoot: string
  /** Canonical declared string from `mt.json`, never the caller's spelling. */
  declared: string
  /** Absolute path inside the project root. */
  path: string
}

/** An error that carries its own HTTP status; routes render it as `{ error }`. */
export class DeclaredPipelineError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message)
    this.name = 'DeclaredPipelineError'
  }
}

/**
 * Resolve `?declared=` against `mt.json -> pipelines`.
 *
 * Only declared paths are reachable — the route never serves an arbitrary readable file. The
 * comparison is on *resolved* paths, so `pipelines/books.ts`, `./pipelines/books.ts` and the
 * absolute path the list route returns all match the same declaration.
 *
 * Errors: 400 for a missing/invalid parameter or a path escaping the root, 404 when nothing is
 * declared under that path (including a missing `mt.json`, which declares nothing), 500 when
 * `mt.json` exists but is invalid — an operator must see that, not an empty list.
 */
export async function resolveDeclaredPipeline(event: H3Event): Promise<DeclaredPipeline> {
  const declaredParam = getQuery(event).declared
  if (typeof declaredParam !== 'string' || declaredParam.trim() === '') {
    throw new DeclaredPipelineError(400, 'declared is required')
  }

  const projectRoot = serveRootOf(event)
  const config = await readMtConfig(projectRoot)
  const requested = resolveInsideRoot(projectRoot, declaredParam)
  const pipelines: unknown = (config as { pipelines?: unknown }).pipelines

  if (Array.isArray(pipelines)) {
    for (const entry of pipelines) {
      if (typeof entry !== 'string') continue
      let candidate: string
      try {
        candidate = resolveInsideRoot(projectRoot, entry)
      } catch {
        continue
      }
      if (candidate !== requested) continue
      await assertExists(candidate, entry)
      return { projectRoot, declared: entry, path: candidate }
    }
  }

  throw new DeclaredPipelineError(404, `Pipeline not declared: ${declaredParam}`)
}

async function assertExists(path: string, declared: string): Promise<void> {
  try {
    await stat(path)
  } catch {
    throw new DeclaredPipelineError(404, `Pipeline not found: ${declared}`)
  }
}

/** Render an error as the route's stable `{ error }` body with an explicit status. */
export function sendJsonError(event: H3Event, error: unknown): { error: string } {
  const status =
    error instanceof DeclaredPipelineError
      ? error.statusCode
      : error instanceof PathOutsideRootError
        ? 400
        : 500
  const message = error instanceof PathOutsideRootError ? 'Path outside project' : messageOf(error)
  setResponseStatus(event, status)
  return { error: message }
}

/** Module loaders can throw plain objects, so never rely on `instanceof Error` alone. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message !== '') return message
    try {
      return JSON.stringify(error)
    } catch {
      return String(error)
    }
  }
  return String(error)
}
