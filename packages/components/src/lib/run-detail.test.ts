import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InspectDocument } from './chrome-api'
import { fetchRunInfo, formatElapsed, inspectToMarkdown, prettyJson } from './run-detail'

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
    ['2026-01-01T00:00:12.000Z', '12s'],
    ['2026-01-01T00:01:04.000Z', '1m 04s'],
    ['2026-01-01T01:02:03.000Z', '1h 02m 03s'],
  ])('formats %s as %s', (now, expected) => {
    expect(formatElapsed(start, Date.parse(now))).toBe(expected)
  })

  it('returns an em dash for an invalid start', () => {
    expect(formatElapsed('not-a-date')).toBe('—')
  })

  it('clamps a future start to zero seconds', () => {
    expect(formatElapsed(start, Date.parse('2025-12-31T23:59:59.000Z'))).toBe('0s')
  })
})
