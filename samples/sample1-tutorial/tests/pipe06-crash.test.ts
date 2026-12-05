import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fromPersisted, itemOf } from '@mt/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BASE_ENV, MT_BIN, SAMPLE_DIR } from './helpers.js'

/**
 * UC016 — recover from a hard crash.
 *
 * `pipe06-stop-resume.test.ts` proves the graceful path (SIGINT → `paused` → `mt resume`).
 * This file kills the process with SIGKILL: no signal handler runs, no `paused` state is
 * written, and the only thing a resume can trust is what the last mid-run persist put on
 * disk. `runner.persist.every: 1` makes that boundary deterministic — every target write is
 * followed by a persist, so after item 1 the state.json cursor is 1 (and only after the
 * target fsynced the line, because the persist clamps the cursor through `checkpoint()`).
 */

const PIPELINE = join(SAMPLE_DIR, 'pipelines', 'pipe06-stop-resume.ts')
const PIPELINE_ID = 'pipe06-stop-resume'
const STAGING_PREFIX = 'stop-resume.jsonl.tmp.'

let WORK_ROOT = ''
let JSONL_DIR = ''
let LATCH_DIR = ''
let OUTPUT = ''
let RUNS_DIR = ''

const sleep = (ms: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, ms))

interface PersistedState {
  pipelineId: string
  state: string
  checkpoint: { cursor?: unknown }
}

async function listRuns(): Promise<string[]> {
  const entries = await readdir(RUNS_DIR, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

async function readState(runId: string): Promise<PersistedState> {
  return JSON.parse(await readFile(join(RUNS_DIR, runId, 'state.json'), 'utf-8')) as PersistedState
}

/** Fresh private project root — its own `.mt/` and relative URIs, plus the persist cadence. */
async function reset(): Promise<void> {
  await rm(WORK_ROOT, { recursive: true, force: true })
  await mkdir(WORK_ROOT, { recursive: true })
  await writeFile(
    join(WORK_ROOT, 'mt.json'),
    `${JSON.stringify(
      {
        project: { name: 'pipe06-crash' },
        settings: { 'llm.tool': 'mock', 'runner.persist.every': 1 },
      },
      null,
      2,
    )}\n`,
    'utf-8',
  )
  await mkdir(LATCH_DIR, { recursive: true })
  await writeFile(join(LATCH_DIR, '1.latch'), '')
}

/** `{ item }` values tapped by the pipeline, in processing order, from captured stdout. */
function tappedItems(stdout: string): number[] {
  const items: number[] = []
  for (const line of stdout.split('\n')) {
    if (!line.includes('stop-resume item')) continue
    const match = /"item":(\d+)/.exec(line)
    if (match?.[1] !== undefined) items.push(Number(match[1]))
  }
  return items
}

/**
 * Wait until the mid-run persist recorded cursor 1 — i.e. item 1 reached the target
 * durably and the checkpoint tree agrees. This is the exact state a crash must be able
 * to resume from.
 */
async function waitForDurableCursor(
  timeoutMs: number,
  stdout: () => string,
): Promise<{ runId: string; state: PersistedState }> {
  const deadline = Date.now() + timeoutMs
  let seen = 'no run yet'
  while (Date.now() < deadline) {
    for (const runId of await listRuns()) {
      const state = await readState(runId).catch(() => undefined)
      if (state?.pipelineId !== PIPELINE_ID) continue
      seen = `state=${state.state} cursor=${String(state.checkpoint.cursor)}`
      if (state.checkpoint.cursor === 1 && tappedItems(stdout()).includes(1)) {
        return { runId, state }
      }
    }
    await sleep(25)
  }
  throw new Error(`timed out waiting for the durable cursor to reach 1 (${seen})`)
}

/** SIGKILL the child and report the terminating signal. */
function killHard(proc: ReturnType<typeof spawn>): Promise<NodeJS.Signals | null> {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(proc.signalCode)
  return new Promise((resolveExit) => {
    proc.once('exit', (_code, signal) => resolveExit(signal))
    proc.kill('SIGKILL')
  })
}

/**
 * Hermetic child env: `MT_VAULT` points at a path that never exists, so a host-level
 * `~/.mt/vault.json` cannot make the run fail (an invalid host vault is unrelated to a
 * crash test, and the test needs no vault).
 */
function testEnv(): Record<string, string> {
  return { ...BASE_ENV, MT_VAULT: join(WORK_ROOT, 'vault.absent.json') }
}

async function stagingFiles(): Promise<string[]> {
  const entries = await readdir(JSONL_DIR).catch(() => [] as string[])
  return entries.filter((entry) => entry.startsWith(STAGING_PREFIX))
}

beforeAll(async () => {
  WORK_ROOT = await mkdtemp(join(SAMPLE_DIR, 'tmp-pipe06-crash-'))
  JSONL_DIR = join(WORK_ROOT, 'input')
  LATCH_DIR = join(JSONL_DIR, 'latches')
  OUTPUT = join(JSONL_DIR, 'stop-resume.jsonl')
  RUNS_DIR = join(WORK_ROOT, '.mt', 'runs')
})

afterAll(async () => {
  await rm(WORK_ROOT, { recursive: true, force: true })
})

describe('pipe06 hard crash (SIGKILL)', () => {
  it('resumes from the durable cursor and writes every item exactly once', async () => {
    await reset()

    const child = spawn(process.execPath, [MT_BIN, 'run', PIPELINE], {
      cwd: WORK_ROOT,
      stdio: 'pipe',
      env: testEnv(),
    })
    let runStdout = ''
    let runStderr = ''
    child.stdout?.on('data', (chunk) => {
      runStdout += String(chunk)
    })
    child.stderr?.on('data', (chunk) => {
      runStderr += String(chunk)
    })

    // Item 2 has no latch: the run parks there, after item 1 is committed and persisted.
    const { runId } = await waitForDurableCursor(20_000, () => runStdout)
    const signal = await killHard(child)
    expect(signal, `expected SIGKILL, stderr: ${runStderr}`).toBe('SIGKILL')

    // A hard crash wrote no terminal state: the run is still `running` and resumable.
    const crashed = await readState(runId)
    expect(crashed.state).toBe('running')
    expect(crashed.checkpoint.cursor).toBe(1)

    // The durable output of item 1 lives in the run-scoped staging file (the target only
    // publishes on close), one line — exactly what the cursor claims.
    const [stagedFile] = await stagingFiles()
    if (stagedFile === undefined) throw new Error('no staging file survived the crash')
    const stagedLines = (await readFile(join(JSONL_DIR, stagedFile), 'utf-8')).trimEnd().split('\n')
    expect(stagedLines).toHaveLength(1)
    // The final path was never published — recovery depends on the staging file, not a rename.
    expect(existsSync(OUTPUT)).toBe(false)

    // Crash boundary: `started` with no `paused`/`failed` after it.
    const crashedEvents = await readFile(join(RUNS_DIR, runId, 'events.jsonl'), 'utf-8')
    expect(crashedEvents).toContain('"type":"started"')
    expect(crashedEvents).not.toContain('"type":"paused"')
    expect(crashedEvents).not.toContain('"type":"failed"')

    for (const item of [2, 3, 4, 5]) {
      await writeFile(join(LATCH_DIR, `${item}.latch`), '')
    }

    const resumeStdout = execFileSync(process.execPath, [MT_BIN, 'resume', runId], {
      cwd: WORK_ROOT,
      stdio: 'pipe',
      env: testEnv(),
      encoding: 'utf-8',
      timeout: 20_000,
    })

    expect((await readState(runId)).state).toBe('done')

    // No duplicate target lines, in order, each item exactly once.
    const lines = (await readFile(OUTPUT, 'utf-8')).trimEnd().split('\n')
    const items = lines.map((line) => itemOf(fromPersisted<number>(JSON.parse(line))))
    expect(items).toEqual([1, 2, 3, 4, 5])
    expect(new Set(items).size).toBe(items.length)

    // No rework: item 1 was processed in the killed session only, never replayed.
    expect(tappedItems(runStdout)).toEqual([1])
    expect(tappedItems(resumeStdout)).toEqual([2, 3, 4, 5])

    // The staging file was published onto the final path, not left behind.
    expect(await stagingFiles()).toHaveLength(0)

    const finalEvents = await readFile(join(RUNS_DIR, runId, 'events.jsonl'), 'utf-8')
    expect(finalEvents).toContain('"type":"resumed"')
    expect(finalEvents).toContain('"type":"done"')
  }, 45_000)
})
