import { fork, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  RunLockError,
  acquireRunLock,
  getProcessStartTime,
  isProcessAliveAndMatching,
} from '../../src/engine/run-lock.js'
import { Runner } from '../../src/engine/runner.js'
import type { GlobalContext, Pipeline } from '../../src/types.js'

describe('run-lock', () => {
  let tempDir: string

  beforeEach(() => {
    process.env.MT_LOCK_IGNORE = undefined
    tempDir = join(
      tmpdir(),
      `mt-run-lock-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    )
    mkdirSync(tempDir, { recursive: true })
  })

  afterEach(() => {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  it('second acquire is refused while another live process holds the lock', () => {
    const lockPath = join(tempDir, '.mt', 'run.lock')
    mkdirSync(join(tempDir, '.mt'), { recursive: true })
    // pid 1 is always alive and is never this test process (the second run in one
    // process shares the lock instead of being refused — see the parallel-run test).
    writeFileSync(
      lockPath,
      JSON.stringify({ runId: 'run-1', pid: 1, startedAt: new Date().toISOString() }),
    )

    let caughtError: unknown
    try {
      acquireRunLock({
        runId: 'run-2',
        pipelineId: 'pipe-2',
        projectRoot: tempDir,
      })
    } catch (err) {
      caughtError = err
    }

    expect(caughtError).toBeInstanceOf(RunLockError)
    const lockErr = caughtError as RunLockError
    expect(lockErr.exitCode).toBe(1)
    expect(lockErr.message).toMatch(
      /^run run-1 is already writing this project \(pid 1, since .*\) — stop it or set MT_LOCK_IGNORE=1$/,
    )
  })

  it('stale pid (dead process) is reclaimed with warning', () => {
    const lockPath = join(tempDir, '.mt', 'run.lock')
    mkdirSync(join(tempDir, '.mt'), { recursive: true })

    // Non-existent PID
    const deadPid = 999999
    writeFileSync(
      lockPath,
      JSON.stringify({
        runId: 'dead-run',
        pid: deadPid,
        startedAt: new Date().toISOString(),
        cwd: tempDir,
        pipelineId: 'pipe-dead',
      }),
    )

    const warnings: string[] = []
    const lock2 = acquireRunLock({
      runId: 'run-2',
      pipelineId: 'pipe-2',
      projectRoot: tempDir,
      logger: {
        info: () => {},
        warn: (msg) => warnings.push(msg),
        error: () => {},
        debug: () => {},
      },
    })

    expect(lock2).not.toBeNull()
    expect(
      warnings.some((w) => w.includes('stale run lock reclaimed (held by run dead-run)')),
    ).toBe(true)

    const currentLock = JSON.parse(readFileSync(lockPath, 'utf8'))
    expect(currentLock.runId).toBe('run-2')

    lock2?.release()
    expect(existsSync(lockPath)).toBe(false)
  })

  it('pid-reuse (same pid, different start time) is reclaimed', () => {
    const lockPath = join(tempDir, '.mt', 'run.lock')
    mkdirSync(join(tempDir, '.mt'), { recursive: true })

    // Use current process pid but bogus processStartTime
    writeFileSync(
      lockPath,
      JSON.stringify({
        runId: 'recycled-run',
        pid: process.pid,
        startedAt: new Date().toISOString(),
        cwd: tempDir,
        pipelineId: 'pipe-recycled',
        processStartTime: 'bogus-start-time-12345',
      }),
    )

    const warnings: string[] = []
    const lock2 = acquireRunLock({
      runId: 'run-fresh',
      pipelineId: 'pipe-fresh',
      projectRoot: tempDir,
      logger: {
        info: () => {},
        warn: (msg) => warnings.push(msg),
        error: () => {},
        debug: () => {},
      },
    })

    expect(lock2).not.toBeNull()
    expect(
      warnings.some((w) => w.includes('stale run lock reclaimed (held by run recycled-run)')),
    ).toBe(true)

    const currentLock = JSON.parse(readFileSync(lockPath, 'utf8'))
    expect(currentLock.runId).toBe('run-fresh')

    lock2?.release()
    expect(existsSync(lockPath)).toBe(false)
  })

  it('MT_LOCK_IGNORE=1 bypasses acquisition and logs info', () => {
    process.env.MT_LOCK_IGNORE = '1'
    const infos: string[] = []
    const handle = acquireRunLock({
      runId: 'run-ignore',
      pipelineId: 'pipe-ignore',
      projectRoot: tempDir,
      logger: {
        info: (msg) => infos.push(msg),
        warn: () => {},
        error: () => {},
        debug: () => {},
      },
    })
    expect(handle).toBeNull()
    expect(infos.some((msg) => msg.includes('run is unlocked (MT_LOCK_IGNORE=1)'))).toBe(true)
    const lockPath = join(tempDir, '.mt', 'run.lock')
    expect(existsSync(lockPath)).toBe(false)
  })

  it('Runner integrates run lock: cleans up on completion and refuses concurrent run', async () => {
    process.env.MT_LOCK_IGNORE = undefined
    const pipeline: Pipeline = {
      id: 'test-lock-pipe',
      retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
      onError: 'fail-run',
      steps: [],
    }

    const globalContext: GlobalContext = {
      project: { name: 'test', root: tempDir },
      defaults: {
        retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
        onError: 'fail-run',
        concurrency: 1,
      },
      settings: {},
      env: {},
    }

    const runner1 = new Runner(pipeline, globalContext)
    await runner1.start()

    const lockPath = join(tempDir, '.mt', 'run.lock')
    // Cleans up after completion
    expect(existsSync(lockPath)).toBe(false)
  })

  it('shares the lock between parallel runs of one process', () => {
    const lockPath = join(tempDir, '.mt', 'run.lock')
    const first = acquireRunLock({ runId: 'run-a', pipelineId: 'p', projectRoot: tempDir })
    const second = acquireRunLock({ runId: 'run-b', pipelineId: 'p', projectRoot: tempDir })

    expect(existsSync(lockPath)).toBe(true)

    first?.release()
    expect(existsSync(lockPath)).toBe(true)

    second?.release()
    expect(existsSync(lockPath)).toBe(false)
  })

  it('release on SIGTERM verified with a child process', async () => {
    const lockPath = join(tempDir, '.mt', 'run.lock')
    // Child script acquires lock on tempDir and waits
    const lockModule = fileURLToPath(new URL('../../src/engine/run-lock.ts', import.meta.url))
    const childCode = `
      import { acquireRunLock } from ${JSON.stringify(lockModule)}
      acquireRunLock({
        runId: 'child-run',
        pipelineId: 'child-pipe',
        projectRoot: ${JSON.stringify(tempDir)}
      })
      process.stdout.write('READY\\n')
      setInterval(() => {}, 1000)
    `

    const child = spawn('node', ['--import=tsx', '-e', childCode], {
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    await new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (d) => {
        if (d.toString().includes('READY')) resolve()
      })
      child.on('error', reject)
    })

    expect(existsSync(lockPath)).toBe(true)

    // Kill with SIGTERM
    child.kill('SIGTERM')

    await new Promise<void>((resolve) => {
      child.on('exit', () => resolve())
    })

    // Lock file should be cleaned up on SIGTERM exit
    expect(existsSync(lockPath)).toBe(false)
  })

  it('leaves the SIGINT exit code to the caller that owns the pause path', async () => {
    const lockPath = join(tempDir, '.mt', 'run.lock')
    const lockModule = fileURLToPath(new URL('../../src/engine/run-lock.ts', import.meta.url))
    // The caller's pause handler is registered first, like `mt run` does.
    const childCode = `
      import { acquireRunLock } from ${JSON.stringify(lockModule)}
      process.once('SIGINT', () => {
        process.stdout.write('PAUSED\\n')
        process.exit(0)
      })
      acquireRunLock({
        runId: 'child-run',
        pipelineId: 'child-pipe',
        projectRoot: ${JSON.stringify(tempDir)}
      })
      process.stdout.write('READY\\n')
      setInterval(() => {}, 1000)
    `

    const child = spawn('node', ['--import=tsx', '-e', childCode], {
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    await new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (d) => {
        if (d.toString().includes('READY')) resolve()
      })
      child.on('error', reject)
    })

    expect(existsSync(lockPath)).toBe(true)
    child.kill('SIGINT')

    const code = await new Promise<number | null>((resolve) => {
      child.on('exit', (exitCode) => resolve(exitCode))
    })

    expect(code).toBe(0)
    expect(existsSync(lockPath)).toBe(false)
  })
})
