import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InspectDocument } from './chrome-api'
import {
  checkpointSummary,
  fetchRunInfo,
  filterLogLines,
  formatElapsed,
  inspectToMarkdown,
  isReachedState,
  prettyJson,
} from './run-detail'

const DOCUMENT: InspectDocument = {
  runId: 'abcdef12-3456',
  pipelineId: 'demo-pipe',
  state: 'running',
  startedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:01:04.000Z',
  checkpoint: {
    stepId: 'source',
    state: 'done',
    children: [{ stepId: 'tool', state: 'failed', error: 'boom' }],
  },
  logTail: ['[INFO] start', '[ERROR] boom'],
  deadLetters: [
    {
      timestamp: '2026-01-01T00:01:00.000Z',
      stepId: 'tool',
      error: { name: 'Error', message: 'bad envelope' },
    },
  ],
  files: ['state.json', 'run.log'],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchRunInfo', () => {
  it('loads one run from the encoded endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'a/b', state: 'done' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRunInfo('a/b')).resolves.toEqual({ id: 'a/b', state: 'done' })
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/a%2Fb')
  })

  it('surfaces the error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({ message: 'Run not found' }),
      }),
    )

    await expect(fetchRunInfo('missing')).rejects.toThrow('Run not found')
  })
})

describe('inspectToMarkdown', () => {
  it('renders the summary, nested checkpoint, dead letter and fenced log', () => {
    const markdown = inspectToMarkdown(DOCUMENT)

    expect(markdown).toContain('# Run abcdef12')
    expect(markdown).toContain('**Pipeline:** demo-pipe')
    expect(markdown).toContain('**State:** running')
    expect(markdown).toContain('**Started/Updated:** 2026-01-01T00:00:00.000Z')
    expect(markdown).toContain('## Checkpoint')
    expect(markdown).toContain('- done source')
    expect(markdown).toContain('  - failed tool — boom')
    expect(markdown).toContain('## Dead letters')
    expect(markdown).toContain('Error: bad envelope')
    expect(markdown).toContain('## Log')
    expect(markdown).toContain('```text\n[INFO] start\n[ERROR] boom\n```')
  })

  it('uses None. and a no-checkpoint line for empty sections', () => {
    const markdown = inspectToMarkdown({
      ...DOCUMENT,
      checkpoint: null,
      deadLetters: [],
      logTail: [],
    })

    expect(markdown).toContain('## Checkpoint\n\nNo checkpoint yet.')
    expect(markdown).toContain('## Dead letters\n\nNone.')
  })

  it('grows the fence when a log line contains a backtick run', () => {
    const markdown = inspectToMarkdown({ ...DOCUMENT, logTail: ['before', '```'] })
    expect(markdown).toContain('````text\nbefore\n```\n````')
  })
})

describe('prettyJson', () => {
  it('pretty-prints nested JSON with two-space indentation', () => {
    expect(prettyJson({ a: [1, 2], b: null })).toBe(
      '{\n  "a": [\n    1,\n    2\n  ],\n  "b": null\n}',
    )
  })

  it('renders undefined and stringify-hostile values without throwing', () => {
    expect(prettyJson(undefined)).toBe('undefined')
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(prettyJson(cyclic)).toBe('[object Object]')
    expect(prettyJson(10n)).toBe('10')
  })
})

describe('formatElapsed', () => {
  const start = '2026-01-01T00:00:00.000Z'

  it.each([
    ['2026-01-01T00:00:00.050Z', '50ms'],
    ['2026-01-01T00:00:02.000Z', '2s'],
    ['2026-01-01T00:02:05.000Z', '2m 05s'],
    ['2026-01-01T00:02:00.000Z', '2m'],
    ['2026-01-01T02:40:00.000Z', '2h 40m'],
    ['2026-01-01T02:00:00.000Z', '2h'],
    ['2026-01-04T04:00:00.000Z', '3d 4h'],
    ['2026-01-04T00:00:00.000Z', '3d'],
  ])('formats %s as %s', (now, expected) => {
    expect(formatElapsed(start, Date.parse(now))).toBe(expected)
  })

  it('returns an em dash for an invalid start', () => {
    expect(formatElapsed('not-a-date')).toBe('—')
  })

  it('clamps a future start to zero milliseconds', () => {
    expect(formatElapsed(start, Date.parse('2025-12-31T23:59:59.000Z'))).toBe('0ms')
  })
})

describe('checkpointSummary', () => {
  it('counts every node once, including nested children', () => {
    expect(checkpointSummary(DOCUMENT.checkpoint)).toEqual({ total: 2, done: 1, failed: 1 })
  })

  it('returns zeroes for a missing checkpoint', () => {
    expect(checkpointSummary(null)).toEqual({ total: 0, done: 0, failed: 0 })
  })
})

describe('isReachedState', () => {
  it('treats pending as not reached and everything else as reached', () => {
    expect(isReachedState('pending')).toBe(false)
    expect(isReachedState('done')).toBe(true)
    expect(isReachedState('failed')).toBe(true)
    expect(isReachedState('running')).toBe(true)
  })
})

describe('filterLogLines', () => {
  const lines = ['[INFO] start', '[INFO] done', '[ERROR] Boom']

  it('matches case-insensitively and keeps document order', () => {
    expect(filterLogLines(lines, 'INFO')).toEqual(['[INFO] start', '[INFO] done'])
    expect(filterLogLines(lines, 'boom')).toEqual(['[ERROR] Boom'])
  })

  it('returns every line for an empty or whitespace query', () => {
    expect(filterLogLines(lines, '   ')).toEqual(lines)
  })

  it('returns no lines when nothing matches', () => {
    expect(filterLogLines(lines, 'missing')).toEqual([])
  })
})
