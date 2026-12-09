import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collectFilterStats, readRunFilterStats } from '../src/run-artifacts.js'
import type { RunEvent } from '../src/types/run-events.js'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

function event(overrides: Partial<RunEvent>): RunEvent {
  return { type: 'step-done', ts: '2026-01-01T00:00:00.000Z', runId: 'run-1', ...overrides }
}

describe('collectFilterStats', () => {
  it('keeps only filter step-done events that carry stats', () => {
    const events: RunEvent[] = [
      event({ type: 'started' }),
      event({ stepId: 'tool-1' }),
      event({
        stepId: 'filter-1',
        stats: { filter: 'filter://keep-long', kept: 8, dropped: 2 },
      }),
    ]
    expect(collectFilterStats(events)).toEqual([
      { stepId: 'filter-1', filter: 'filter://keep-long', kept: 8, dropped: 2 },
    ])
  })

  it('supersedes an earlier attempt of the same step after a resume', () => {
    const events: RunEvent[] = [
      event({ stepId: 'filter-1', stats: { filter: 'filter://a', kept: 1, dropped: 5 } }),
      event({ stepId: 'filter-1', stats: { filter: 'filter://a', kept: 5, dropped: 1 } }),
    ]
    expect(collectFilterStats(events)).toEqual([
      { stepId: 'filter-1', filter: 'filter://a', kept: 5, dropped: 1 },
    ])
  })

  it('ignores step-done events without a step id', () => {
    const events: RunEvent[] = [event({ stats: { filter: 'filter://a', kept: 1, dropped: 0 } })]
    expect(collectFilterStats(events)).toEqual([])
  })
})

describe('readRunFilterStats', () => {
  it('reads stats from events.jsonl and skips a truncated line', async () => {
    const runDir = await mkdtemp(join(tmpdir(), 'mt-filter-stats-'))
    cleanups.push(() => rm(runDir, { recursive: true, force: true }))
    const lines = [
      JSON.stringify(
        event({ stepId: 'filter-1', stats: { filter: 'filter://a', kept: 3, dropped: 1 } }),
      ),
      '{"type":"step-done","ts":',
    ]
    await writeFile(join(runDir, 'events.jsonl'), `${lines.join('\n')}\n`)

    expect(await readRunFilterStats(runDir)).toEqual([
      { stepId: 'filter-1', filter: 'filter://a', kept: 3, dropped: 1 },
    ])
  })

  it('reads as none when the run has no events file', async () => {
    const runDir = await mkdtemp(join(tmpdir(), 'mt-filter-stats-'))
    cleanups.push(() => rm(runDir, { recursive: true, force: true }))
    expect(await readRunFilterStats(runDir)).toEqual([])
  })
})
