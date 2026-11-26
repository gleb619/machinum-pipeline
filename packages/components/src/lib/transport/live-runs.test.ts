import { describe, expect, it } from 'vitest'
import { type LiveRun, mergeLiveRuns, reconcileRuns } from './live-runs'

interface Row {
  id: string
  state: string
  started?: string
  pipelineName?: string
}

const create = (run: LiveRun): Row => ({
  id: run.id,
  state: run.state,
  ...(run.started === undefined ? {} : { started: run.started }),
})

describe('mergeLiveRuns', () => {
  it('updates known ids in place and keeps the metadata only /api/runs carries', () => {
    const current: Row[] = [{ id: 'a', state: 'running', pipelineName: 'pipe01.ts' }]
    const next = mergeLiveRuns(current, [{ id: 'a', state: 'done', rev: '1' }], create)

    expect(next).toEqual([{ id: 'a', state: 'done', pipelineName: 'pipe01.ts' }])
  })

  it('prepends ids a snapshot introduces and drops ids it no longer lists', () => {
    const current: Row[] = [
      { id: 'gone', state: 'done' },
      { id: 'a', state: 'running' },
    ]
    const next = mergeLiveRuns(
      current,
      [
        { id: 'a', state: 'running', rev: '1' },
        { id: 'b', state: 'running', started: '2026-01-01T00:00:00.000Z', rev: '2' },
      ],
      create,
    )

    expect(next.map((run) => run.id)).toEqual(['b', 'a'])
    expect(next[0]?.started).toBe('2026-01-01T00:00:00.000Z')
  })

  it('keeps object identity for rows whose state did not change', () => {
    const current: Row[] = [{ id: 'a', state: 'done' }]
    const next = mergeLiveRuns(current, [{ id: 'a', state: 'done', rev: '1' }], create)
    expect(next[0]).toBe(current[0])
  })
})

describe('reconcileRuns', () => {
  it('prefers fetched rows and keeps live-only ids on top', () => {
    const current: Row[] = [
      { id: 'fresh', state: 'running' },
      { id: 'a', state: 'running' },
    ]
    const next = reconcileRuns(current, [{ id: 'a', state: 'running', pipelineName: 'pipe01.ts' }])

    expect(next.map((run) => run.id)).toEqual(['fresh', 'a'])
    expect(next[1]?.pipelineName).toBe('pipe01.ts')
  })

  it('returns the fetched list when it already covers every live id', () => {
    const next = reconcileRuns<Row>([{ id: 'a', state: 'running' }], [{ id: 'a', state: 'done' }])
    expect(next).toEqual([{ id: 'a', state: 'done' }])
  })
})
