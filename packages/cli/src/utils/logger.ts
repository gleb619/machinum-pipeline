import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { formatJsonLogLine, formatLogLine } from '@mt/core'
import type { LogFormat, LogSeverity, Logger } from '@mt/core'

export type { LogFormat }

// constants-allow: structural sink map, not a tunable literal
const CONSOLE_SINK: Record<LogSeverity, (line: string) => void> = {
  debug: (line) => console.debug(line),
  info: (line) => console.log(line),
  warn: (line) => console.warn(line),
  error: (line) => console.error(line),
}

/**
 * Extract `--json`/`--jsonl` flags from a CLI arg list. Both spellings select the
 * JSONL log format. Returns the format and the remaining (positional) args, so flag
 * position does not matter and optional positional args survive.
 */
export function extractLogFormat(args: string[]): { format: LogFormat; args: string[] } {
  let format: LogFormat = 'text'
  const rest: string[] = []
  for (const arg of args) {
    if (arg === '--json' || arg === '--jsonl') {
      format = 'json'
    } else {
      rest.push(arg)
    }
  }
  return { format, args: rest }
}

/**
 * Duplex logger — writes to both console and a per-run .mt log file.
 *
 * The run id is not known when the logger is created, so lines are buffered until
 * `setRunId()` binds the logger to a run. The buffer is then flushed to
 * `<logDir>/<runId>/run.log` — the file `mt inspect <runId>` reads.
 *
 * `format` applies to both sinks: `text` is the shared markdown-safe human line,
 * `json` emits one JSON object per line (JSONL).
 */
export class DuplexLogger implements Logger {
  private readonly logDir: string
  private readonly format: LogFormat
  private runId: string | null = null
  private buffered: string[] = []
  private pendingWrites: Promise<void> = Promise.resolve()

  constructor(logDir: string, format: LogFormat = 'text') {
    this.logDir = logDir
    this.format = format
  }

  /**
   * Bind the logger to a run. Lines logged before this call are buffered and
   * flushed to `<logDir>/<runId>/run.log`.
   */
  setRunId(runId: string): void {
    if (this.runId === runId) return
    this.runId = runId
    const buffered = this.buffered
    this.buffered = []
    for (const line of buffered) {
      this.enqueue(line)
    }
  }

  /** Resolve once every queued line has been written to disk. */
  async flush(): Promise<void> {
    await this.pendingWrites
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.emit('info', message, meta)
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.emit('warn', message, meta)
  }

  error(message: string, meta?: Record<string, unknown>): void {
    this.emit('error', message, meta)
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.emit('debug', message, meta)
  }

  private emit(level: LogSeverity, message: string, meta?: Record<string, unknown>): void {
    const line = this.formatLine(level, message, meta, new Date())
    if (level !== 'debug' || Boolean(process.env.MT_DEBUG)) CONSOLE_SINK[level](line)
    this.write(line)
  }

  private write(line: string): void {
    const entry = `${line}\n`
    if (!this.runId) {
      this.buffered.push(entry)
      return
    }
    this.enqueue(entry)
  }

  private formatLine(
    level: LogSeverity,
    message: string,
    meta: Record<string, unknown> | undefined,
    timestamp: Date,
  ): string {
    return this.format === 'json'
      ? formatJsonLogLine(level, message, meta, timestamp)
      : formatLogLine(level, message, meta, timestamp)
  }

  private enqueue(line: string): void {
    const runId = this.runId
    if (!runId) return
    const runDir = join(this.logDir, runId)
    const logFile = join(runDir, 'run.log')
    this.pendingWrites = this.pendingWrites.then(async () => {
      try {
        await mkdir(runDir, { recursive: true })
        await appendFile(logFile, line, 'utf-8')
      } catch {
        // Silently fail on file logging errors
      }
    })
  }
}
