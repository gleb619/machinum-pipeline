import { formatJsonLogLine, formatLogLine } from '../../logging.js'
import type { Logger, RunLogLevel, RunnerOptions } from '../../types.js'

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

/** Severity order used by {@link RunLogLevel}; `silent` sits past every emitted level. */
// constants-allow: typed with a module-local type
const RUN_LOG_RANK: Readonly<Record<RunLogLevel, number>> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  silent: 4,
}

type EmittedLevel = Exclude<RunLogLevel, 'silent'>

/**
 * Keep one level for the per-step log file. With no run level configured every line is kept
 * (legacy): `MT_DEBUG` only ever filtered the console copy, never the file.
 */
function fileAllows(host: LogHost, level: EmittedLevel): boolean {
  const configured = host.options.logLevel
  if (configured === undefined) return true
  return RUN_LOG_RANK[level] >= RUN_LOG_RANK[configured]
}

/**
 * Keep one level for the console copy. An explicit `logLevel: 'debug'` turns debug on without
 * `MT_DEBUG`; with no run level the process-wide `MT_DEBUG` gate stays in charge.
 */
function consoleAllows(host: LogHost, level: EmittedLevel): boolean {
  if (level === 'debug' && host.options.logLevel === undefined) return Boolean(process.env.MT_DEBUG)
  return fileAllows(host, level)
}

/** Logger scoped to one step: console lines plus `runs/<id>/logs/<step>.log`. */
export function createRunnerLogger(host: LogHost, stepId?: string): Logger {
  const emit =
    (level: EmittedLevel, consoleFn: (...args: unknown[]) => void) =>
    (message: string, meta?: Record<string, unknown>): void => {
      if (consoleAllows(host, level)) consoleFn(formatRunnerLine(host, level, message, meta))
      if (stepId && fileAllows(host, level)) writeLog(host, stepId, level, message, meta)
    }
  return {
    info: emit('info', console.log),
    warn: emit('warn', console.warn),
    error: emit('error', console.error),
    debug: emit('debug', console.debug),
  }
}
