import { type ChildProcess, spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Retained output lines per run; older lines fall out of the ring and keep the tail. */
export const SCRIPT_RUN_LINE_CAP = 5000
/** SIGTERM grace period before a stopped run is sent SIGKILL. */
export const SCRIPT_STOP_TIMEOUT_MS = 5000

export type ScriptRunStatus = 'running' | 'done' | 'failed' | 'stopped'
export type ScriptStream = 'stdout' | 'stderr'
export type PackageManager = 'pnpm' | 'yarn' | 'npm'

/** One output line with its monotonic cursor. `text` never carries a timestamp. */
export interface ScriptLine {
  seq: number
  stream: ScriptStream
  text: string
  at: string
}

/** In-memory state of one `package.json` script execution. */
export interface ScriptRunRecord {
  id: string
  projectRoot: string
  name: string
  command: string
  startedAt: string
  status: ScriptRunStatus
  exitCode: number | null
  endedAt?: string
  /** Text of retained lines (tail of the ring), parallel to {@link entries}. */
  lines: string[]
  /** Structured retained lines, oldest first. */
  entries: ScriptLine[]
  /** Last seq ever assigned (not only retained); the `since` cursor advances monotonically. */
  seq: number
}

/** API shape of `GET /api/scripts/:id?since=<seq>`. */
export interface ScriptRunSnapshot {
  id: string
  name: string
  command: string
  status: ScriptRunStatus
  exitCode: number | null
  startedAt: string
  endedAt?: string
  lines: ScriptLine[]
  nextSince: number
}

interface ScriptRuntime {
  record: ScriptRunRecord
  child?: ChildProcess
  carry: Record<ScriptStream, string>
  killTimer?: NodeJS.Timeout
}

const runs = new Map<string, ScriptRuntime>()

/** `s<base36 timestamp><random 4>`: small, greppable, no UUID hyphens. */
function mintScriptRunId(): string {
  const suffix = randomInt(36 ** 4)
    .toString(36)
    .padStart(4, '0')
  return `s${Date.now().toString(36)}${suffix}`
}

/** Lockfile-based package manager detection; `pnpm` is the house default. */
export function detectPackageManager(projectRoot: string): PackageManager {
  if (existsSync(join(projectRoot, 'pnpm-lock.yaml'))) return 'pnpm'
  if (existsSync(join(projectRoot, 'yarn.lock'))) return 'yarn'
  if (existsSync(join(projectRoot, 'package-lock.json'))) return 'npm'
  return 'pnpm'
}

/** The active run for a project+script name, if any (duplicate guard). */
export function findRunningScriptRun(
  projectRoot: string,
  name: string,
): ScriptRunRecord | undefined {
  for (const { record } of runs.values()) {
    if (record.status === 'running' && record.projectRoot === projectRoot && record.name === name) {
      return record
    }
  }
  return undefined
}

/**
 * Register a record without spawning anything. `startScriptRun` uses it after spawning;
 * tests use it to exercise the ring/status logic without a child process.
 */
export function createScriptRun(input: {
  projectRoot: string
  name: string
  command: string
  child?: ChildProcess
}): ScriptRunRecord {
  const record: ScriptRunRecord = {
    id: mintScriptRunId(),
    projectRoot: input.projectRoot,
    name: input.name,
    command: input.command,
    startedAt: new Date().toISOString(),
    status: 'running',
    exitCode: null,
    lines: [],
    entries: [],
    seq: 0,
  }
  const runtime: ScriptRuntime = { record, carry: { stdout: '', stderr: '' } }
  runs.set(record.id, runtime)
  if (input.child !== undefined) attachChild(runtime, input.child)
  return record
}

/**
 * Start `<pm> run <name>` in `projectRoot`. Returns `undefined` when the same project+name is
 * already running, so the caller can answer 409 without a second lookup.
 */
export function startScriptRun(options: {
  projectRoot: string
  name: string
}): ScriptRunRecord | undefined {
  if (findRunningScriptRun(options.projectRoot, options.name) !== undefined) return undefined
  const pm = detectPackageManager(options.projectRoot)
  const child = spawn(pm, ['run', options.name], {
    cwd: options.projectRoot,
    env: { ...process.env },
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  })
  return createScriptRun({
    projectRoot: options.projectRoot,
    name: options.name,
    command: `${pm} run ${options.name}`,
    child,
  })
}

function attachChild(runtime: ScriptRuntime, child: ChildProcess): void {
  runtime.child = child
  attachStream(runtime, 'stdout', child.stdout)
  attachStream(runtime, 'stderr', child.stderr)
  child.on('error', (error: Error) => {
    appendScriptOutput(runtime.record.id, 'stderr', `[spawn error] ${error.message}\n`)
    finishScriptRun(runtime.record.id, null)
  })
  child.on('exit', (code: number | null) => {
    finishScriptRun(runtime.record.id, code)
  })
}

function attachStream(
  runtime: ScriptRuntime,
  stream: ScriptStream,
  source: NodeJS.ReadableStream | null,
): void {
  if (source === null) return
  source.setEncoding('utf8')
  source.on('data', (chunk: string) => {
    appendScriptOutput(runtime.record.id, stream, chunk)
  })
}

/**
 * Append a raw chunk to a run. Chunks are split on `\n`; a trailing partial line is carried
 * until the next chunk (or flushed by {@link finishScriptRun}). `\r` from CRLF is stripped.
 */
export function appendScriptOutput(id: string, stream: ScriptStream, chunk: string): void {
  const runtime = runs.get(id)
  if (runtime === undefined) return
  const parts = (runtime.carry[stream] + chunk).split('\n')
  runtime.carry[stream] = parts.pop() ?? ''
  for (const part of parts) pushLine(runtime, stream, part.replace(/\r$/, ''))
}

function pushLine(runtime: ScriptRuntime, stream: ScriptStream, text: string): void {
  const { record } = runtime
  record.seq += 1
  record.entries.push({ seq: record.seq, stream, text, at: new Date().toISOString() })
  record.lines.push(text)
  if (record.entries.length > SCRIPT_RUN_LINE_CAP) {
    const overflow = record.entries.length - SCRIPT_RUN_LINE_CAP
    record.entries.splice(0, overflow)
    record.lines.splice(0, overflow)
  }
}

function flushCarry(runtime: ScriptRuntime): void {
  for (const stream of ['stdout', 'stderr'] as const) {
    const rest = runtime.carry[stream]
    runtime.carry[stream] = ''
    if (rest !== '') pushLine(runtime, stream, rest.replace(/\r$/, ''))
  }
}

/**
 * Settle a run when its child exits. A run already marked `stopped` stays stopped; otherwise
 * exit code 0 is `done` and anything else is `failed`.
 */
export function finishScriptRun(id: string, exitCode: number | null): void {
  const runtime = runs.get(id)
  if (runtime === undefined) return
  const { record } = runtime
  flushCarry(runtime)
  if (runtime.killTimer !== undefined) {
    clearTimeout(runtime.killTimer)
    runtime.killTimer = undefined
  }
  if (record.status === 'running') {
    record.status = exitCode === 0 ? 'done' : 'failed'
  }
  if (record.exitCode === null) record.exitCode = exitCode
  record.endedAt ??= new Date().toISOString()
  runtime.child = undefined
}

/**
 * Stop a run: status flips to `stopped` immediately, then the child gets SIGTERM and SIGKILL
 * after {@link SCRIPT_STOP_TIMEOUT_MS}. Returns false for an unknown id.
 */
export function stopScriptRun(id: string): boolean {
  const runtime = runs.get(id)
  if (runtime === undefined) return false
  const { record, child } = runtime
  if (record.status !== 'running') return true
  record.status = 'stopped'
  record.endedAt ??= new Date().toISOString()
  if (child !== undefined && child.exitCode === null && !child.killed) {
    child.kill('SIGTERM')
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL')
    }, SCRIPT_STOP_TIMEOUT_MS)
    timer.unref()
    runtime.killTimer = timer
  }
  return true
}

/** The live record for an id (not a copy); undefined for an unknown id. */
export function getScriptRun(id: string): ScriptRunRecord | undefined {
  return runs.get(id)?.record
}

/**
 * API snapshot of one run: only lines with `seq > since`, plus the cursor to use next.
 * Unknown ids return undefined (the route answers 404).
 */
export function scriptRunSnapshot(id: string, since = 0): ScriptRunSnapshot | undefined {
  const runtime = runs.get(id)
  if (runtime === undefined) return undefined
  const { record } = runtime
  return {
    id: record.id,
    name: record.name,
    command: record.command,
    status: record.status,
    exitCode: record.exitCode,
    startedAt: record.startedAt,
    ...(record.endedAt === undefined ? {} : { endedAt: record.endedAt }),
    lines: record.entries.filter((line) => line.seq > since),
    nextSince: record.seq,
  }
}

/** Clear the in-memory registry (tests; a server restart loses the same state). */
export function resetScriptRegistry(): void {
  for (const runtime of runs.values()) {
    if (runtime.killTimer !== undefined) clearTimeout(runtime.killTimer)
  }
  runs.clear()
}
