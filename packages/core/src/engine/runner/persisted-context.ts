import {
  CREDENTIAL_CONTAINER_KEY,
  CREDENTIAL_KEY_PATTERN,
  CREDENTIAL_PATH_KEY,
  REDACTED,
} from '../../constants.js'
import type { GlobalContext, RunContext } from '../../types.js'

/**
 * Shape of `.mt/runs/<id>/context.json`: a snapshot of the run's identity plus the
 * non-sensitive part of its global context. Environment values and live handles
 * (logger, metrics, vault, filters) are never persisted.
 */
export interface PersistedRunContext {
  runId: string
  pipelineId: string
  startedAt: string
  checkpoint: RunContext['checkpoint']
  artifactsDir: string
  /** Value of `MT_ONLY_CHAPTERS` at run start, so `mt resume` replays the same selection. */
  chapterSelection?: string
  global: {
    project: GlobalContext['project']
    defaults: GlobalContext['defaults']
    settings: Record<string, unknown>
  }
}

export function persistedRunContext(runContext: RunContext): PersistedRunContext {
  const selection = runContext.global.env.MT_ONLY_CHAPTERS
  return {
    runId: runContext.runId,
    pipelineId: runContext.pipelineId,
    startedAt: runContext.startedAt,
    checkpoint: {
      stepId: runContext.checkpoint.stepId,
      depth: runContext.checkpoint.depth,
      path: [...runContext.checkpoint.path],
    },
    artifactsDir: runContext.artifactsDir,
    ...(selection ? { chapterSelection: selection } : {}),
    global: {
      project: { ...runContext.global.project },
      defaults: {
        retry: { ...runContext.global.defaults.retry },
        onError: runContext.global.defaults.onError,
        concurrency: runContext.global.defaults.concurrency,
      },
      settings: maskSettings(runContext.global.settings) as Record<string, unknown>,
    },
  }
}

/** Recursively replace credential-looking settings values; `secrets.envFile` stays readable. */
function maskSettings(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => maskSettings(entry))
  if (!isPlainObject(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    if (key.toLowerCase() === CREDENTIAL_CONTAINER_KEY && isPlainObject(child)) {
      out[key] = Object.fromEntries(
        Object.entries(child).map(([name, item]) => [
          name,
          name.toLowerCase() === CREDENTIAL_PATH_KEY ? item : REDACTED,
        ]),
      )
    } else if (key.toLowerCase() === CREDENTIAL_CONTAINER_KEY || isCredentialKey(key)) {
      out[key] = REDACTED
    } else {
      out[key] = maskSettings(child)
    }
  }
  return out
}

function isCredentialKey(key: string): boolean {
  const normalized = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[.-]/g, '_')
    .toLowerCase()
  return normalized !== CREDENTIAL_CONTAINER_KEY && CREDENTIAL_KEY_PATTERN.test(normalized)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
