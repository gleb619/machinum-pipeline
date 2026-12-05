import { spawnSync } from 'node:child_process'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fromPersisted, itemOf } from '@mt/core'
import type { DeadLetterEntry } from '@mt/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BASE_ENV, MT_BIN, SAMPLE_DIR, privateProject } from './helpers.js'

/**
 * UC018 — skip item on error.
 *
 * `packages/core/tests/engine/` covers the policy inside the Runner; this proves the same
 * contract end to end through `mt run`: one poisoned item among six must not decide the
 * outcome of the other five. The skip is asserted three ways — the target output (5 lines,
 * no hole), the persisted run state (`done`), and the engine's own log lines, which is the
 * only place a dropped item is visible at all. The `fail-run` variant runs the identical
 * flow to show the contrast: non-zero exit, state `failed`, and a stream that stops at the
 * poisoned item instead of skipping past it.
 *
 * The third variant, UC019, is the same drop under `dead-letter`: the run still ends `done`
 * with five items in the target, and the poisoned envelope plus its error show up in
 * `.mt/runs/<id>/dead-letter.jsonl` instead of vanishing.
 *
 * Every run goes into a private project root: the failed run leaves a `.mt/` tree and a
 * truncated output file behind on purpose, and neither belongs in the shared sample folders.
 */

const PIPE = join(SAMPLE_DIR, 'pipelines', 'pipe14-error-policies.ts')
const SKIP_OUTPUT = join('input', 'error-policies-skip.jsonl')
const FAIL_OUTPUT = join('input', 'error-policies-fail.jsonl')
const DEAD_LETTER_OUTPUT = join('input', 'error-policies-dead-letter.jsonl')

let root = ''

interface RunOutcome {
  status: number | null
  /** stdout plus stderr: engine warnings are logged on stderr. */
  output: string
}

function runPipe(pipelineName?: string): RunOutcome {
  const args = ['run', PIPE]
  if (pipelineName !== undefined) args.push('--pipeline', pipelineName)
  const result = spawnSync(process.execPath, [MT_BIN, ...args], {
    cwd: root,
    encoding: 'utf-8',
    // MT_VAULT names a path that never exists: a host-level `~/.mt/vault.json` is unrelated
    // to error policies, and an invalid one would fail the run before the pipeline starts.
    env: { ...BASE_ENV, MT_VAULT: join(root, 'vault.absent.json') },
    timeout: 60_000,
  })
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

/** Run directory of one pipeline's most recent run, located by the `pipelineId` in `state.json`. */
async function runDirOf(pipelineId: string): Promise<string> {
  const runsDir = join(root, '.mt', 'runs')
  for (const runId of await readdir(runsDir)) {
    const runDir = join(runsDir, runId)
    const state = JSON.parse(
      await readFile(join(runDir, 'state.json'), 'utf-8').catch(() => '{}'),
    ) as {
      pipelineId?: string
    }
    if (state.pipelineId === pipelineId) return runDir
  }
  throw new Error(`no run of '${pipelineId}' under ${runsDir}`)
}

/** Terminal state of the run of one pipeline, read from its `state.json`. */
async function stateOf(pipelineId: string): Promise<string> {
  const file = join(await runDirOf(pipelineId), 'state.json')
  const state = JSON.parse(await readFile(file, 'utf-8')) as { state?: string }
  return String(state.state)
}

/** Entries of the run's `dead-letter.jsonl`, parsed one JSON object per line. */
async function deadLetterEntries(pipelineId: string): Promise<DeadLetterEntry[]> {
  const file = join(await runDirOf(pipelineId), 'dead-letter.jsonl')
  const content = await readFile(file, 'utf-8')
  return content
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as DeadLetterEntry)
}

async function outputItems(relativePath: string): Promise<number[]> {
  const lines = (await readFile(join(root, relativePath), 'utf-8')).trimEnd().split('\n')
  return lines.map((line) => itemOf(fromPersisted<number>(JSON.parse(line))))
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

beforeAll(async () => {
  root = await privateProject('pipe14', {})
  await mkdir(join(root, 'input'), { recursive: true })
})

afterAll(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true })
})

describe('pipe14 error policies', () => {
  it('skips the failing item under skip-item, keeps its siblings, finishes the run', async () => {
    const outcome = runPipe()

    expect(outcome.status).toBe(0)
    expect(await outputItems(SKIP_OUTPUT)).toEqual([10, 20, 30, 50, 60])
    expect(await stateOf('pipe14-skip-item')).toBe('done')

    // Logged, never silent: retry exhausted, error reported, item dropped.
    expect(outcome.output).toContain('Tool pipe14-quality-gate failed (attempt 1)')
    expect(outcome.output).toContain('Tool pipe14-quality-gate failed after retries')
    expect(outcome.output).toContain('skipping item: Error: item 4 rejected by the quality gate')
    expect(outcome.output).toContain('Pipeline complete')

    // The poisoned item never reaches the rest of the stream.
    expect(countOccurrences(outcome.output, 'pipe14 item survived')).toBe(5)
    expect(outcome.output).not.toContain('"survived":40')
  })

  it('routes the failing item to dead-letter.jsonl and still finishes the run', async () => {
    const outcome = runPipe('deadLetterPipeline')

    expect(outcome.status).toBe(0)
    expect(await outputItems(DEAD_LETTER_OUTPUT)).toEqual([10, 20, 30, 50, 60])
    expect(await stateOf('pipe14-dead-letter')).toBe('done')

    const entries = await deadLetterEntries('pipe14-dead-letter')
    expect(entries).toHaveLength(1)
    const entry = entries[0]
    if (!entry) throw new Error('expected one dead-letter entry')

    expect(entry.error).toEqual({
      message: 'item 4 rejected by the quality gate',
      name: 'Error',
    })
    expect(entry.stepId).toMatch(/^tool-pipe14-quality-gate-\d+$/)
    expect(Number.isNaN(Date.parse(entry.timestamp))).toBe(false)

    // The persisted envelope carries the payload (id + `item` variable), not the in-flight meta,
    // and the entry never leaks secret material (a spot-check, not a schema guarantee).
    expect(itemOf(fromPersisted<number>(entry.envelope))).toBe(4)
    expect(JSON.stringify(entry)).not.toMatch(/api[-_]?key|secret|password|token/i)

    // Logged, never silent: the engine names both the failure and the dead-letter write, and
    // the poisoned item stays out of the surviving stream.
    expect(outcome.output).toContain('Tool pipe14-quality-gate failed after retries')
    expect(outcome.output).toContain('written to dead-letter queue')
    expect(countOccurrences(outcome.output, 'pipe14 item survived')).toBe(5)
    expect(outcome.output).not.toContain('"survived":40')
  })

  it('fails the run on the same item under the default fail-run policy', async () => {
    const outcome = runPipe('failRunPipeline')

    expect(outcome.status).not.toBe(0)
    expect(await stateOf('pipe14-fail-run')).toBe('failed')
    expect(outcome.output).toContain('Tool pipe14-quality-gate failed after retries')
    expect(outcome.output).not.toContain('skipping item')
    expect(outcome.output).not.toContain('Pipeline complete')

    // The stream aborts at the poisoned item: the target closes in a `finally` and commits
    // only what already arrived, so the siblings after it (50, 60) never reach the file.
    expect(await outputItems(FAIL_OUTPUT)).toEqual([10, 20, 30])
  })
})
