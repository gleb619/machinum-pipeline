import { describe, expect, it } from 'vitest'
import {
  type RunEventLine,
  eventLevel,
  filterEventLines,
  levelPasses,
  matchesQuery,
  parseRunEventLine,
  runStateFromEvent,
  stepPatchFromEvent,
  stripAnsi,
  trimEventLines,
} from './run-events'

function line(payload: Record<string, unknown>, raw = JSON.stringify(payload)): string {
  return raw
}

describe('stripAnsi', () => {
  it('removes colour and cursor sequences', () => {
    expect(stripAnsi('\u001B[31mfailed\u001B[0m')).toBe('failed')
    expect(stripAnsi('\u001B[2J\u001B[1;1H\u001B[38;5;208mwarn\u001B[0m')).toBe('warn')
  })

  it('leaves plain text untouched', () => {
    expect(stripAnsi('step-done parse')).toBe('step-done parse')
  })
})

describe('eventLevel', () => {
  it('maps the lifecycle types onto severities', () => {
    expect(eventLevel('failed', { type: 'failed' })).toBe('error')
    expect(eventLevel('paused', { type: 'paused' })).toBe('warn')
    expect(eventLevel('started', { type: 'started' })).toBe('info')
    expect(eventLevel('step-done', { type: 'step-done' })).toBe('info')
  })

  it('lets an explicit level win', () => {
    expect(eventLevel('step-done', { type: 'step-done', level: 'DEBUG' })).toBe('debug')
    expect(eventLevel('message', { type: 'message', level: 'error' })).toBe('error')
  })

  it('treats an unknown record as debug', () => {
    expect(eventLevel('heartbeat', { type: 'heartbeat' })).toBe('debug')
  })
})

describe('parseRunEventLine', () => {
  it('reads a step-done event into a row', () => {
    const row = parseRunEventLine(
      line({ type: 'step-done', ts: '2026-11-29T12:04:15.000Z', runId: 'r1', stepId: 'validate' }),
      0,
      128,
    )
    expect(row).toMatchObject({
      seq: 0,
      id: 128,
      type: 'step-done',
      level: 'info',
      stepId: 'validate',
      text: 'step-done validate',
    })
  })

  it('keeps the error text and marks the row as an error', () => {
    const row = parseRunEventLine(line({ type: 'failed', error: 'boom', runId: 'r1' }), 1, null)
    expect(row.level).toBe('error')
    expect(row.text).toBe('failed — boom')
  })

  it('summarises filter stats', () => {
    const row = parseRunEventLine(
      line({ type: 'step-done', stepId: 'filter-a', stats: { kept: 3, dropped: 1 } }),
      2,
      null,
    )
    expect(row.text).toBe('step-done filter-a kept 3 · dropped 1')
  })

  it('never throws on a truncated or non-JSON line', () => {
    const row = parseRunEventLine('{"type":"started",ts', 3, null)
    expect(row.type).toBe('raw')
    expect(row.level).toBe('debug')
    expect(row.payload).toBeNull()
    expect(row.raw).toBe('{"type":"started",ts')
  })

  it('strips ANSI escapes out of the raw payload before parsing', () => {
    const row = parseRunEventLine('\u001B[31m{"type":"done","ts":"t"}\u001B[0m', 4, null)
    expect(row.type).toBe('done')
    expect(row.raw).toBe('{"type":"done","ts":"t"}')
  })

  it('labels an item envelope by its message when there is no step', () => {
    const row = parseRunEventLine(
      line({ item: { text: 'x' }, meta: { source: 'http', timestamp: 't' } }),
      5,
      null,
    )
    expect(row.type).toBe('message')
    expect(row.text).toContain('http')
  })
})

describe('level and query filters', () => {
  const rows = [
    parseRunEventLine(line({ type: 'started' }), 0, null),
    parseRunEventLine(line({ type: 'paused' }), 1, null),
    parseRunEventLine(line({ type: 'failed', error: 'boom' }), 2, null),
    parseRunEventLine('debug noise', 3, null),
  ]

  it('filters by severity threshold', () => {
    expect(levelPasses('info', 'ALL')).toBe(true)
    expect(levelPasses('debug', 'INFO')).toBe(false)
    expect(levelPasses('error', 'WARN')).toBe(true)
    expect(filterEventLines(rows, 'WARN', '')).toHaveLength(2)
    expect(filterEventLines(rows, 'ERROR', '')).toHaveLength(1)
    expect(filterEventLines(rows, 'DEBUG', '')).toHaveLength(4)
  })

  it('searches the rendered text and the raw line, case-insensitively', () => {
    expect(matchesQuery(rows[0] as RunEventLine, ' START ')).toBe(true)
    expect(matchesQuery(rows[2] as RunEventLine, 'boom')).toBe(true)
    expect(filterEventLines(rows, 'ALL', 'noise')).toHaveLength(1)
    expect(filterEventLines(rows, 'ALL', 'nothing')).toHaveLength(0)
  })

  it('keeps arrival order', () => {
    const kept = filterEventLines(rows, 'ALL', '').map((row) => row.seq)
    expect(kept).toEqual([0, 1, 2, 3])
  })
})

describe('stream-derived patches', () => {
  it('maps lifecycle events onto run states', () => {
    expect(runStateFromEvent('started')).toBe('running')
    expect(runStateFromEvent('resumed')).toBe('running')
    expect(runStateFromEvent('paused')).toBe('paused')
    expect(runStateFromEvent('done')).toBe('done')
    expect(runStateFromEvent('failed')).toBe('failed')
    expect(runStateFromEvent('step-done')).toBeNull()
  })

  it('patches a named step in place and ignores the rest', () => {
    const done = parseRunEventLine(line({ type: 'step-done', stepId: 'parse' }), 0, null)
    expect(stepPatchFromEvent(done)).toEqual({ stepId: 'parse', state: 'done' })
    const nameless = parseRunEventLine(line({ type: 'step-done' }), 1, null)
    expect(stepPatchFromEvent(nameless)).toBeNull()
    expect(stepPatchFromEvent(parseRunEventLine(line({ type: 'started' }), 2, null))).toBeNull()
  })
})

describe('trimEventLines', () => {
  it('drops the oldest rows past the cap and never the newest', () => {
    const rows = Array.from({ length: 5 }, (_, index) => index)
    expect(trimEventLines(rows, 3)).toEqual([2, 3, 4])
    expect(trimEventLines(rows, 10)).toEqual([0, 1, 2, 3, 4])
  })
})
