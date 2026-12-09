import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { VLT_ANSI_ESCAPE, VLT_FIND_TIMEOUT_MS, VLT_STDERR_SUMMARY_LIMIT } from '../constants.js'

export interface VltFindFailure {
  exitCode: number | null
  code: string | null
  signal: NodeJS.Signals | null
  stderr: string
  timedOut: boolean
}

export class VltFindError extends Error {
  readonly exitCode: number | null
  readonly code: string | null
  readonly signal: NodeJS.Signals | null
  readonly stderr: string
  readonly timedOut: boolean

  constructor(failure: VltFindFailure) {
    super('vlt find failed')
    this.name = 'VltFindError'
    this.exitCode = failure.exitCode
    this.code = failure.code
    this.signal = failure.signal
    this.stderr = failure.stderr
    this.timedOut = failure.timedOut
  }
}

/**
 * Key names from `vlt find` (T379). The command prints `ID  NAME  LABELS`; values never appear,
 * so this is safe to run for the read-only Vault inventory. A failure rejects with a
 * {@link VltFindError} carrying the exit code, signal and a short stderr summary.
 */
export function listVltNames(binary: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      ['find'],
      {
        env: { ...env, VLT_CONFIG_PATH: env.VLT_CONFIG_PATH ?? join(homedir(), '.vlt.toml') },
        timeout: VLT_FIND_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new VltFindError({
              exitCode: typeof error.code === 'number' ? error.code : null,
              code: typeof error.code === 'string' ? error.code : null,
              signal: error.signal ?? null,
              stderr: summarizeStderr(stderr),
              timedOut: error.killed === true,
            }),
          )
          return
        }
        resolve(parseVltFind(stdout))
      },
    )
  })
}

export function parseVltFind(stdout: string): string[] {
  const lines = stdout.replace(VLT_ANSI_ESCAPE, '').split(/\r?\n/)
  const headerIndex = lines.findIndex((line) => /^\s*ID\s+NAME\s+LABELS/.test(line))
  const header = lines[headerIndex]
  const column = header === undefined ? undefined : nameColumn(header)
  const names = new Set<string>()
  for (const [index, line] of lines.entries()) {
    if (index === headerIndex || line.trim() === '') continue
    const name =
      column === undefined ? fallbackName(line) : line.slice(column.start, column.end).trim()
    if (name !== '') names.add(name)
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

interface NameColumn {
  start: number
  end: number | undefined
}

function nameColumn(header: string): NameColumn {
  const start = header.indexOf('NAME')
  const labels = header.indexOf('LABELS', start + 'NAME'.length)
  return { start, end: labels === -1 ? undefined : labels }
}

function fallbackName(line: string): string {
  const columns = line.trim().split(/\s{2,}/)
  return columns[1]?.trim() ?? /^\s*\d+\s+(.+)$/.exec(line)?.[1]?.trim() ?? ''
}

function summarizeStderr(stderr: string): string {
  const line = stderr
    .replace(VLT_ANSI_ESCAPE, '')
    .split(/\r?\n/)
    .find((entry) => entry.trim() !== '')
  return line === undefined ? '' : line.trim().slice(0, VLT_STDERR_SUMMARY_LIMIT)
}
