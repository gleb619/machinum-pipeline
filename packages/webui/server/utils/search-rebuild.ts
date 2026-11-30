import { access, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import {
  Runner,
  createRunId,
  familyFromSource,
  importPipelineModule,
  isProcess,
  loadGlobalContext,
} from '@mt/core'
import type { Pipeline, Process } from '@mt/core'
import { createError } from 'h3'
import { withProjectRootEnv } from './project-root-env.js'
import { PathOutsideRootError, resolveInsideRoot } from './resolve-inside-root.js'
import { registerRunner, removeRunner } from './runner-registry.js'

/**
 * Start the project's search-index pipeline as a normal run (T423).
 *
 * The rebuild route never writes `.mt/` itself: it starts a Runner, exactly like
 * `POST /api/runs/start`, and the pipeline's tools write the index. Requests are coalesced for
 * one second (a double click returns the same run) and a longer-running rebuild answers 409.
 */

/** Declared pipeline used when the request names none. */
export const DEFAULT_SEARCH_INDEX_PIPELINE = 'pipelines/search-index.ts'

/** One active rebuild per project root. */
interface ActiveRebuild {
  runId: string
  startedAt: number
}

const active = new Map<string, ActiveRebuild>()

/** Test hook: forget every in-flight rebuild. */
export function resetSearchRebuilds(): void {
  active.clear()
}

export interface SearchRebuildResult {
  runId: string
  family: string
  pipelineId: string
  pipelineName: string
  /** True when a rebuild started less than a second ago was returned instead of a new one. */
  coalesced?: boolean
}

export interface SearchRebuildOptions {
  projectRoot: string
  /** Declared pipeline path; default {@link DEFAULT_SEARCH_INDEX_PIPELINE}. */
  pipeline?: string
  pipelineName?: string
}

/**
 * Resolve the runnable pipeline of a module: a named export when asked for, else the
 * `default`/`pipeline` export, else the first exported pipeline (process → first child).
 */
function resolveTarget(
  module: Record<string, unknown>,
  pipelineName?: string,
): { pipeline: Pipeline; exportName?: string } | undefined {
  const candidates = pipelineName === undefined ? ['default', 'pipeline'] : [pipelineName]
  for (const key of candidates) {
    const value = module[key]
    const pipeline = pipelineOf(value)
    if (pipeline !== undefined) return { pipeline, exportName: key }
    const child = firstChildOf(value, pipelineName)
    if (child !== undefined) return { pipeline: child, exportName: key }
  }
  for (const [key, value] of Object.entries(module)) {
    const pipeline = pipelineOf(value)
    if (pipeline !== undefined && (pipelineName === undefined || pipeline.id === pipelineName)) {
      return { pipeline, exportName: key }
    }
  }
  return undefined
}

function pipelineOf(value: unknown): Pipeline | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const candidate = value as { id?: unknown; steps?: unknown }
  return typeof candidate.id === 'string' && Array.isArray(candidate.steps)
    ? (value as Pipeline)
    : undefined
}

function firstChildOf(value: unknown, pipelineName?: string): Pipeline | undefined {
  if (!isProcess(value)) return undefined
  const process = value as Process
  if (pipelineName === undefined) return process.pipelines[0]
  return process.pipelines.find((pipeline) => pipeline.id === pipelineName)
}

async function waitForFile(path: string, timeoutMs = 1_500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await access(path)
      return
    } catch {
      await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 20))
    }
  }
}

/** Start (or coalesce) a search-index rebuild run. */
export async function startSearchRebuild(
  options: SearchRebuildOptions,
): Promise<SearchRebuildResult> {
  const { projectRoot } = options
  const declared = options.pipeline ?? DEFAULT_SEARCH_INDEX_PIPELINE

  const running = active.get(projectRoot)
  if (running !== undefined) {
    if (Date.now() - running.startedAt < 1_000) {
      const state = await readRunState(projectRoot, running.runId)
      return {
        runId: running.runId,
        family: state?.family ?? '',
        pipelineId: state?.pipelineId ?? '',
        pipelineName: state?.pipelineName ?? '',
        coalesced: true,
      }
    }
    throw createError({
      statusCode: 409,
      statusMessage: 'A search index rebuild is already running',
    })
  }

  let resolvedPath: string
  try {
    resolvedPath = resolveInsideRoot(projectRoot, declared)
  } catch (error) {
    if (error instanceof PathOutsideRootError) {
      throw createError({ statusCode: 400, statusMessage: 'Pipeline path outside project' })
    }
    throw error
  }
  try {
    await access(resolvedPath)
  } catch {
    throw createError({
      statusCode: 404,
      statusMessage: `Search index pipeline not found: ${declared}`,
    })
  }

  let module: Record<string, unknown>
  try {
    module = (await withProjectRootEnv(projectRoot, () =>
      importPipelineModule(resolvedPath),
    )) as Record<string, unknown>
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw createError({
      statusCode: 500,
      statusMessage: `Search index pipeline failed to load: ${message}`,
    })
  }

  const target = resolveTarget(module, options.pipelineName)
  if (target === undefined) {
    throw createError({
      statusCode: 400,
      statusMessage: `Invalid search index pipeline: ${declared}`,
    })
  }

  const globalContext = await loadGlobalContext(projectRoot)
  const sourceText = await readFile(resolvedPath, 'utf-8')
  const family = familyFromSource(sourceText)
  const runId = createRunId(sourceText)
  const runner = new Runner(target.pipeline, globalContext, {
    pipelineFile: relative(projectRoot, resolvedPath),
    pipelineName: target.exportName,
    runId,
    family,
    traceSteps: false,
  })

  active.set(projectRoot, { runId, startedAt: Date.now() })
  const started = runner.start()
  registerRunner(runId, runner)
  void started
    .catch(() => undefined)
    .finally(() => {
      removeRunner(runId)
      const current = active.get(projectRoot)
      if (current?.runId === runId) active.delete(projectRoot)
    })

  await waitForFile(join(projectRoot, '.mt', 'runs', runId, 'events.jsonl'))
  return {
    runId,
    family,
    pipelineId: target.pipeline.id,
    pipelineName: target.exportName ?? target.pipeline.id,
  }
}

interface RunSummary {
  family?: string
  pipelineId?: string
  pipelineName?: string
}

async function readRunState(projectRoot: string, runId: string): Promise<RunSummary | undefined> {
  try {
    const raw = await readFile(join(projectRoot, '.mt', 'runs', runId, 'state.json'), 'utf-8')
    return JSON.parse(raw) as RunSummary
  } catch {
    return undefined
  }
}
