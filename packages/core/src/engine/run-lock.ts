/**
 * Run lock for preventing concurrent runs in the same project root.
 *
 * Records `{ runId, pid, startedAt, cwd, pipelineId, processStartTime? }` in `.mt/run.lock`.
 * Stale locks (process dead or pid recycled) are automatically reclaimed with a warning.
 * An active conflicting lock raises RunLockError and exits non-zero unless MT_LOCK_IGNORE=1.
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { formatLogLine } from '../logging.js'

export interface RunLockData {
  runId: string
  pid: number
  startedAt: string
  cwd: string
  pipelineId: string
  processStartTime?: string
}

export class RunLockError extends Error {
  readonly holder: RunLockData
  readonly exitCode = 1

  constructor(holder: RunLockData) {
    const started = holder.startedAt
    super(
      `run ${holder.runId} is already writing this project (pid ${holder.pid}, since ${started}) — stop it or set MT_LOCK_IGNORE=1`,
    )
    this.name = 'RunLockError'
    this.holder = holder
  }
}

export interface RunLockOptions {
  runId: string
  pipelineId: string
  projectRoot: string
  logger?: {
    info(message: string, meta?: Record<string, unknown>): void
    warn(message: string, meta?: Record<string, unknown>): void
    error(message: string, meta?: Record<string, unknown>): void
    debug(message: string, meta?: Record<string, unknown>): void
  }
}

export interface RunLockHandle {
  lockPath: string
  release: () => void
}

/**
 * Read the Linux process start time from /proc/<pid>/stat.
 * Returns undefined if not on Linux or /proc/<pid>/stat is inaccessible.
 */
export function getProcessStartTime(pid: number): string | undefined {
  try {
    const statPath = `/proc/${pid}/stat`
    if (!existsSync(statPath)) return undefined
    const content = readFileSync(statPath, 'utf8')
    const rparen = content.lastIndexOf(')')
    if (rparen === -1) return undefined
    const rest = content.slice(rparen + 2).trim()
    const fields = rest.split(/\s+/)
    // field 22 in stat is starttime (index 19 in 0-indexed rest, since rest starts at field 3: state)
    return fields[19]
  } catch {
    return undefined
  }
}

/**
 * Check if a process with the given PID is alive and matches the recorded start time.
 */
export function isProcessAliveAndMatching(pid: number, recordedStartTime?: string): boolean {
  // First check if PID exists
  try {
    process.kill(pid, 0)
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ESRCH') {
      return false
    }
    // EPERM means process exists but we can't signal it — still alive
  }

  // If we can verify /proc/<pid>, check start time
  if (recordedStartTime !== undefined) {
    const currentStartTime = getProcessStartTime(pid)
    // If we're on a system with /proc and currentStartTime is available:
    if (currentStartTime !== undefined && currentStartTime !== recordedStartTime) {
      // PID was recycled by the OS for a new process!
      return false
    }
  }

  return true
}

const activeSignalCleanups: Array<() => void> = []
let signalHandlersRegistered = false

/** Locks this process holds, keyed by lock path: parallel runs share one lock file. */
const processLocks = new Map<string, { refs: number; runId: string }>()

/** Drop one reference to a lock shared inside this process; remove the file at zero. */
function releaseShared(lockPath: string, runId: string): void {
  const entry = processLocks.get(lockPath)
  if (!entry) return
  entry.refs -= 1
  if (entry.refs > 0) return
  processLocks.delete(lockPath)
  try {
    if (!existsSync(lockPath)) return
    const content = JSON.parse(readFileSync(lockPath, 'utf8')) as RunLockData
    if (content.runId === runId || content.pid === process.pid) {
      unlinkSync(lockPath)
    }
  } catch {
    // ignore unlink/parse errors on cleanup
  }
}

function registerGlobalSignalHandlers(): void {
  if (signalHandlersRegistered) return
  signalHandlersRegistered = true

  // Registered after the caller's own handlers (`mt run`/`mt resume` pause on INT/TERM),
  // so a pre-existing listener means that caller owns the exit path.
  const callerOwnsSigint = process.listenerCount('SIGINT') > 0
  const callerOwnsSigterm = process.listenerCount('SIGTERM') > 0

  const handleSignal = (sig: string) => {
    for (const cleanup of [...activeSignalCleanups]) {
      try {
        cleanup()
      } catch {
        // ignore
      }
    }
    // A caller that owns the pause path exits on its own — ours must not preempt it with 130/143.
    if (sig === 'SIGINT' ? callerOwnsSigint : callerOwnsSigterm) return
    // Otherwise we are the only handler: keep the default signal exit code (128 + n).
    process.exit(sig === 'SIGTERM' ? 143 : 130)
  }

  process.once('SIGTERM', () => handleSignal('SIGTERM'))
  process.once('SIGINT', () => handleSignal('SIGINT'))
}

/**
 * Acquire run lock on .mt/run.lock in projectRoot.
 * If MT_LOCK_IGNORE=1, acquisition is bypassed with an info log line.
 */
export function acquireRunLock(options: RunLockOptions): RunLockHandle | null {
  const { runId, pipelineId, projectRoot, logger } = options

  if (process.env.MT_LOCK_IGNORE === '1') {
    logger?.info('run is unlocked (MT_LOCK_IGNORE=1)')
    return null
  }

  const mtDir = join(projectRoot, '.mt')
  const lockPath = join(mtDir, 'run.lock')
  mkdirSync(mtDir, { recursive: true })

  // `mt run` in parallel mode drives several Runners in one process, so a second
  // acquisition here shares the lock instead of refusing it.
  const shared = processLocks.get(lockPath)
  if (shared) {
    shared.refs += 1
    logger?.info('run lock shared with another run in this process', { runId })
    return { lockPath, release: () => releaseShared(lockPath, runId) }
  }

  const currentStartTime = getProcessStartTime(process.pid)
  const lockData: RunLockData = {
    runId,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    cwd: projectRoot,
    pipelineId,
    ...(currentStartTime !== undefined ? { processStartTime: currentStartTime } : {}),
  }

  // Attempt to write lock file with O_EXCL
  let acquired = false
  while (!acquired) {
    try {
      const fd = openSync(lockPath, 'wx')
      writeFileSync(fd, JSON.stringify(lockData, null, 2))
      closeSync(fd)
      acquired = true
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        throw err
      }
      if (code !== 'EEXIST') {
        throw err
      }

      // Lock file already exists: inspect the holder
      let holder: RunLockData | null = null
      try {
        const raw = readFileSync(lockPath, 'utf8')
        holder = JSON.parse(raw) as RunLockData
      } catch {
        // Corrupt or empty lock file: treat as stale
      }

      if (holder?.pid) {
        const alive = isProcessAliveAndMatching(holder.pid, holder.processStartTime)
        if (alive && holder.pid !== process.pid) {
          // Holder is alive and matches: refuse!
          throw new RunLockError(holder)
        }
        if (alive) {
          // Our own pid (lock written before this module's map knew about it): share it.
          processLocks.set(lockPath, { refs: 1, runId })
          logger?.info('run lock shared with another run in this process', { runId })
          return { lockPath, release: () => releaseShared(lockPath, runId) }
        }
      }

      // Holder is stale: reclaim
      const staleId = holder?.runId ?? 'unknown'
      const warnMsg = `stale run lock reclaimed (held by run ${staleId})`
      if (logger) {
        logger.warn(warnMsg, { oldRunId: staleId, oldPid: holder?.pid })
      } else {
        console.warn(formatLogLine('warn', warnMsg))
      }

      try {
        unlinkSync(lockPath)
      } catch (unlinkErr: unknown) {
        if ((unlinkErr as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw unlinkErr
        }
      }
      // Loop again to try wx open
    }
  }

  processLocks.set(lockPath, { refs: 1, runId })

  let released = false
  const release = () => {
    if (released) return
    released = true
    const index = activeSignalCleanups.indexOf(release)
    if (index !== -1) {
      activeSignalCleanups.splice(index, 1)
    }
    const entry = processLocks.get(lockPath)
    if (entry && entry.refs > 1) {
      entry.refs -= 1
      return
    }
    processLocks.delete(lockPath)
    try {
      if (existsSync(lockPath)) {
        // Only remove if this lock was created by us (matching runId)
        try {
          const content = JSON.parse(readFileSync(lockPath, 'utf8')) as RunLockData
          if (content.runId === runId || content.pid === process.pid) {
            unlinkSync(lockPath)
          }
        } catch {
          unlinkSync(lockPath)
        }
      }
    } catch {
      // ignore unlink errors on cleanup
    }
  }

  activeSignalCleanups.push(release)
  registerGlobalSignalHandlers()
  // A caller that exits synchronously from its own signal handler never reaches the
  // signal cleanup above, so the lock also goes away on any process exit.
  const onExit = () => release()
  process.once('exit', onExit)
  const releaseWithExitHook = () => {
    process.off('exit', onExit)
    release()
  }

  return {
    lockPath,
    release: releaseWithExitHook,
  }
}
