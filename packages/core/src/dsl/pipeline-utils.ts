import { basename, dirname } from 'node:path'
import { createConsoleLogger } from '../logging.js'
import type { Pipeline, PipelineStep, RetryPolicy } from '../types.js'

export interface PipelineConfig {
  id?: string
  retry?: RetryPolicy
  onError?: 'fail-run' | 'skip-item' | 'dead-letter'
  /** Slot name for template holes and host endpoints without `?slot=` (default 'main'). */
  defaultSlot?: string
}

/**
 * Builder-side accessor used by the slot interpreter: returns the builder's pipeline with
 * its own templates applied but WITHOUT the "slot:// without a template" guard — a template
 * legitimately declares holes. Not part of the public `Pipeline` shape.
 */
export const RAW_PIPELINE: unique symbol = Symbol('mt.rawPipeline')

/**
 * Copy of `pipeline` with its steps replaced. A `PipelineBuilder` exposes `id`, `retry`,
 * `onError`, `steps` and `interceptors` as prototype getters, so spreading it would silently
 * drop them — the fields are copied explicitly.
 */
export function withSteps(pipeline: Pipeline, steps: PipelineStep[]): Pipeline {
  return {
    id: pipeline.id,
    retry: pipeline.retry,
    onError: pipeline.onError,
    steps,
    interceptors: pipeline.interceptors,
    envDefaults: pipeline.envDefaults,
  }
}

/**
 * A split-form subflow child without its own target gets a `void://` target injected:
 * the branch must be drained for its side effects, and `void://` discards every envelope.
 * The URI resolves at run time (like an alias), so defining a pipeline never requires the
 * `void://` waypoint to be registered.
 */
export function withVoidTarget(pipeline: Pipeline): Pipeline {
  if (pipeline.steps.some((step) => step.type === 'target')) return pipeline
  return withSteps(pipeline, [...pipeline.steps, { type: 'target', config: { uri: 'void://' } }])
}

/** Type guard for a pipeline-shaped object (`id` string + `steps` array). */
export function isPipeline(value: unknown): value is Pipeline {
  if (typeof value !== 'object' || value === null) return false

  const candidate = value as Partial<Pipeline>
  return typeof candidate.id === 'string' && Array.isArray(candidate.steps)
}

/** Reject non-pipeline template arguments of `definePipeline(config, ...templates)`. */
export function assertTemplates(templates: readonly unknown[]): void {
  for (const [index, template] of templates.entries()) {
    if (!isPipeline(template)) {
      throw new TypeError(
        `definePipeline: templates[${index}] must be an object with a string id and a steps array`,
      )
    }
  }
}

let warnedAboutPipelineId = false

/** One-shot warning: pipeline ids cannot be inferred from the stack under bun. */
function warnUnresolvablePipelineId(): void {
  if (warnedAboutPipelineId) return
  warnedAboutPipelineId = true
  createConsoleLogger().warn(
    '[mt] Cannot infer pipeline id from the call stack on this runtime — pass an explicit ' +
      "`id` to definePipeline({ id: '...' }).",
  )
}

/**
 * Pipeline id derived from a pipeline file path: the file name without extension, or the
 * parent directory name for `index.ts` / `pipeline.ts`.
 */
export function derivePipelineId(filePath: string): string {
  if (!filePath.endsWith('.ts')) return 'default-pipeline'
  const base = basename(filePath, '.ts')
  if (base === 'index' || base === 'pipeline') return basename(dirname(filePath))
  return base
}

/**
 * Extract pipeline ID from caller filename using stack trace analysis.
 * Falls back to 'default-pipeline' if unable to determine.
 */
export function getCallerFileId(): string {
  const originalPrepareStackTrace = Error.prepareStackTrace
  try {
    Error.prepareStackTrace = (_, stack) => stack
    const err = new Error()
    const stack = err.stack as unknown as NodeJS.CallSite[]

    // Bun (and any other engine without V8 call sites) returns a plain string
    // here — the id cannot be derived, so the caller must pass an explicit `id`.
    if (!Array.isArray(stack)) {
      warnUnresolvablePipelineId()
      return 'default-pipeline'
    }

    // Find the caller (skip this function, getCallerFileId, and the definePipeline call)
    for (let i = 2; i < stack.length; i++) {
      const caller = stack[i]
      if (!caller) continue
      if (typeof caller.getFileName !== 'function') continue
      const fileName = caller.getFileName()
      if (fileName?.endsWith('.ts') && !fileName.includes('node_modules')) {
        return derivePipelineId(fileName)
      }
    }
  } catch {
    // Fallback
  } finally {
    Error.prepareStackTrace = originalPrepareStackTrace
  }
  return 'default-pipeline'
}
