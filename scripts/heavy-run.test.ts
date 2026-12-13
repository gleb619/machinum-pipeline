import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/** Regression for T627: two heavy runs in one worktree `rm -rf dist` at once and break the
 * annotation manifest drift test. The per-worktree lock keeps dist writers serialized, so one
 * run can never read another run's half-built `dist`. */

const script = resolve(import.meta.dirname, 'heavy-run.sh')
const roots: string[] = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface Interval {
  start: number
  end: number
}

interface HeavyResult {
  code: number | null
  stderr: string
}

/** Wrap a bash snippet in heavy-run.sh; it records its own start/end epoch ms to `trace`. */
function runHeavy(options: {
  lockDir: string
  worktree: string
  trace: string
  sleepSeconds: string
}): Promise<HeavyResult> {
  const body = `printf '%s ' "$(date +%s%3N)" > "$TRACE"; sleep ${options.sleepSeconds}; date +%s%3N >> "$TRACE"`
  // A nested run (the suite itself may be under heavy-run) skips the lock; drop the marker so
  // these children exercise the real lock.
  const baseEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== 'HEAVY_RUN_HELD'),
  )
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    HEAVY_SLOTS: '2',
    HEAVY_LOCK_DIR: options.lockDir,
    HEAVY_WORKTREE: options.worktree,
    TRACE: options.trace,
  }
  return new Promise((resolveRun) => {
    const child = spawn(script, ['bash', '-c', body], { env, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on('exit', (code) => resolveRun({ code, stderr }))
  })
}

function interval(trace: string): Interval {
  const [start, end] = readFileSync(trace, 'utf8').trim().split(/\s+/).map(Number)
  if (start === undefined || end === undefined) throw new Error(`bad trace: ${trace}`)
  return { start, end }
}

function byStart(a: Interval, b: Interval): number {
  return a.start - b.start
}

describe('heavy-run.sh worktree serialization', () => {
  it('runs two heavy commands in one worktree one after the other', async () => {
    const lockDir = tempDir('heavy-lock-')
    const traces = tempDir('heavy-trace-')
    const a = join(traces, 'a')
    const b = join(traces, 'b')

    const [ra, rb] = await Promise.all([
      runHeavy({ lockDir, worktree: 'shared', trace: a, sleepSeconds: '0.5' }),
      runHeavy({ lockDir, worktree: 'shared', trace: b, sleepSeconds: '0.5' }),
    ])

    expect(ra.code).toBe(0)
    expect(rb.code).toBe(0)
    const [first, second] = [interval(a), interval(b)].sort(byStart) as [Interval, Interval]
    expect(first.end).toBeLessThanOrEqual(second.start)
  })

  it('lets heavy commands in different worktrees overlap', async () => {
    const lockDir = tempDir('heavy-lock-')
    const traces = tempDir('heavy-trace-')
    const a = join(traces, 'a')
    const b = join(traces, 'b')

    await Promise.all([
      runHeavy({ lockDir, worktree: 'wt-a', trace: a, sleepSeconds: '1.5' }),
      runHeavy({ lockDir, worktree: 'wt-b', trace: b, sleepSeconds: '1.5' }),
    ])

    const [first, second] = [interval(a), interval(b)].sort(byStart) as [Interval, Interval]
    expect(second.start).toBeLessThan(first.end)
  })
})
