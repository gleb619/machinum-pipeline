import { describe, expect, it } from 'vitest'
import { parseRunState, runIcon } from '../src/run-state'

const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

describe('parseRunState', () => {
  it('reads the run id, pipeline and state from state.json', () => {
    const state = parseRunState(
      encode({
        runId: 'run-1',
        pipelineId: 'books',
        state: 'running',
        startedAt: '2026-01-02T03:04:05.000Z',
      }),
      'fallback',
    )

    expect(state).toEqual({
      runId: 'run-1',
      pipelineId: 'books',
      state: 'running',
      startedAt: '2026-01-02T03:04:05.000Z',
    })
  })

  it('falls back to the directory name for a broken file', () => {
    expect(parseRunState(new TextEncoder().encode('not json'), 'run-2')).toEqual({
      runId: 'run-2',
    })
  })
})

describe('runIcon', () => {
  it.each([
    ['done', 'pass'],
    ['failed', 'error'],
    ['running', 'sync~spin'],
    ['paused', 'debug-pause'],
    ['pending', 'circle-outline'],
    [undefined, 'circle-outline'],
  ])('maps %s to %s', (state, icon) => {
    expect(runIcon(state)).toBe(icon)
  })
})
