import { formatJsonLogLine, formatLogLine } from '../../logging.js'
import type { Logger, RunnerOptions } from '../../types.js'

/** Minimal store surface the runner logger needs; keeps this module free of `Store` internals. */
export interface LogStore {
  ensureDir(...segments: string[]): Promise<string>
  append(line: string, ...segments: string[]): Promise<unknown>
}

/** Host surface shared by the engine log helpers (implemented by `Runner`). */
export interface LogHost {
  readonly options: RunnerOptions
  readonly store: LogStore
  readonly runId: string | null
}

/** One engine line for both the console and the per-step log file. */
export function formatRunnerLine(
  host: LogHost,
  level: string,
  message: string,
  meta?: Record<string, unknown>,
): string {
  return host.options.logFormat === 'json'
    ? formatJsonLogLine(level, message, meta)
    : formatLogLine(level, message, meta)
}

async function logStep(
  host: LogHost,
  stepId: string,
  level: string,
  message: string,
  meta?: Record<string, unknown>,
): Promise<void> {
  if (!host.runId) return
  const line = `${formatRunnerLine(host, level, message, meta)}\n`
  // Nested checkpoint ids carry path separators — keep log file names flat.
  const file = `${stepId.replace(/[^a-zA-Z0-9._-]/g, '_')}.log`
  await host.store.ensureDir('runs', host.runId, 'logs')
  await host.store.append(line, 'runs', host.runId, 'logs', file)
}

/**
 * Write a log line to the per-step log file, fire-and-forget.
 *
 * The log file is best-effort: a failed write (ENOSPC, EACCES, a run dir removed mid-run) is
 * swallowed here, so it can never surface as an unhandled rejection and kill the process.
 * The console copy of the message is unaffected.
 */
function writeLog(
  host: LogHost,
  stepId: string,
  level: string,
  message: string,
  meta?: Record<string, unknown>,
): void {
  void logStep(host, stepId, level, message, meta).catch((error: unknown) => {
    if (process.env.MT_DEBUG) {
      console.debug(formatRunnerLine(host, 'debug', `Failed to write run log: ${error}`))
    }
  })
}

/** Logger scoped to one step: console lines plus `runs/<id>/logs/<step>.log`. */
export function createRunnerLogger(host: LogHost, stepId?: string): Logger {
  const emit =
    (level: 'info' | 'warn' | 'error' | 'debug', consoleFn: (...args: unknown[]) => void) =>
    (message: string, meta?: Record<string, unknown>): void => {
      consoleFn(formatRunnerLine(host, level, message, meta))
      if (stepId) writeLog(host, stepId, level, message, meta)
    }
  return {
    info: emit('info', console.log),
    warn: emit('warn', console.warn),
    error: emit('error', console.error),
    debug: (message, meta) => {
      if (process.env.MT_DEBUG) console.debug(formatRunnerLine(host, 'debug', message, meta))
      if (stepId) writeLog(host, stepId, 'debug', message, meta)
    },
  }
}
