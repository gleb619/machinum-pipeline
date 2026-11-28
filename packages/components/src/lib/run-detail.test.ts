import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InspectDocument } from './chrome-api'
import {
  checkpointSummary,
  debugSides,
  fetchRunInfo,
  filterLogLines,
  formatElapsed,
  formatMillis,
  formatStepDuration,
  inspectToMarkdown,
  inspectToRunExplain,
  isReachedState,
  logFileContents,
  logFileNames,
  mergedLogText,
  normalizeRunState,
  prettyJson,
  runStateMap,
  stepTimings,
  traceRowFor,
  traceStepRows,
} from './run-detail'

const DEBUG_EXCHANGE = {
  id: 'exchange-1',
  item: { text: 'hello' },
  meta: { chapterId: 'ch-1' },
  variables: [],
}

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
  it('renders the summary and the nested checkpoint only', () => {
    const markdown = inspectToMarkdown(DOCUMENT)

    expect(markdown).toContain('# Run abcdef12')
    expect(markdown).toContain('**Pipeline:** demo-pipe')
    expect(markdown).toContain('**State:** running')
    expect(markdown).toContain('**Started/Updated:** 2026-01-01T00:00:00.000Z')
    expect(markdown).toContain('## Checkpoint')
    expect(markdown).toContain('- done source')
    expect(markdown).toContain('  - failed tool — boom')
  })

  it('keeps dead letters and the log tail out of the human report', () => {
    const markdown = inspectToMarkdown(DOCUMENT)

    expect(markdown).not.toContain('Dead letters')
    expect(markdown).not.toContain('bad envelope')
    expect(markdown).not.toContain('[INFO] start')
    expect(markdown).not.toContain('## Log')
  })

  it('uses a no-checkpoint line for an empty tree', () => {
    const markdown = inspectToMarkdown({
      ...DOCUMENT,
      checkpoint: null,
      deadLetters: [],
      logTail: [],
    })

    expect(markdown).toContain('## Checkpoint\n\nNo checkpoint yet.')
    expect(markdown.trimEnd().endsWith('No checkpoint yet.')).toBe(true)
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

describe('run duration helpers', () => {
  it('formats millisecond spans through one shared formatter', () => {
    expect(formatMillis(0)).toBe('0ms')
    expect(formatMillis(950)).toBe('950ms')
    expect(formatMillis(12_000)).toBe('12s')
    expect(formatMillis(125_000)).toBe('2m 05s')
    expect(formatMillis(7_200_000)).toBe('2h')
  })

  it('prefers recorded step duration and falls back to timestamps', () => {
    expect(
      formatStepDuration({
        index: 0,
        depth: 0,
        stepId: 'p#1',
        state: 'done',
        durationMs: 1_500,
      }),
    ).toBe('1s')
    expect(
      formatStepDuration(
        {
          index: 1,
          depth: 0,
          stepId: 'p#2',
          state: 'running',
          startedAt: '2026-01-01T00:00:00.000Z',
        },
        Date.parse('2026-01-01T00:00:30.000Z'),
      ),
    ).toBe('30s')
    expect(formatStepDuration({ index: 2, depth: 0, stepId: 'p#3', state: 'pending' })).toBe('—')
  })
})

describe('runStateMap', () => {
  const doc: InspectDocument = {
    ...DOCUMENT,
    checkpoint: {
      stepId: 'demo#1',
      state: 'done',
      children: [
        { stepId: 'demo#2', state: 'running' },
        { stepId: 'demo#3', state: 'weird' },
      ],
    },
  }

  it('maps checkpoint ids onto graph node ids and clamps unknown states', () => {
    expect(runStateMap(doc)).toEqual({
      'demo#1': 'done',
      'demo#2': 'running',
      'demo#3': 'pending',
    })
    expect(normalizeRunState('failed')).toBe('failed')
    expect(normalizeRunState('exploded')).toBe('pending')
    expect(runStateMap(null)).toEqual({})
  })

  it('lets explicit step rows win over the checkpoint tree', () => {
    const explicit: InspectDocument = {
      ...doc,
      steps: [{ stepId: 'demo#2', state: 'done', durationMs: 20 }],
    }
    expect(runStateMap(explicit)['demo#2']).toBe('done')
  })
})

describe('stepTimings', () => {
  it('prefers the backend steps array and keeps timing fields', () => {
    const doc: InspectDocument = {
      ...DOCUMENT,
      steps: [
        {
          stepId: 'demo#1',
          state: 'done',
          startedAt: '2026-01-01T00:00:00.000Z',
          finishedAt: '2026-01-01T00:00:01.000Z',
          durationMs: 1_000,
          logFile: 'logs/demo#1.log',
        },
      ],
    }
    expect(stepTimings(doc)).toEqual([
      {
        index: 0,
        depth: 0,
        stepId: 'demo#1',
        state: 'done',
        startedAt: '2026-01-01T00:00:00.000Z',
        finishedAt: '2026-01-01T00:00:01.000Z',
        durationMs: 1_000,
        logFile: 'logs/demo#1.log',
      },
    ])
  })

  it('falls back to the checkpoint tree with depth', () => {
    const timings = stepTimings(DOCUMENT)
    expect(timings.map((step) => [step.stepId, step.depth])).toEqual([
      ['source', 0],
      ['tool', 1],
    ])
    expect(timings[1]?.error).toBe('boom')
  })
})

describe('logFileNames', () => {
  it('normalises summary objects and plain strings, falling back to timing log files', () => {
    expect(
      logFileNames({
        ...DOCUMENT,
        logFiles: [{ name: 'a.log', lines: 1, bytes: 2 }, 'b.log'],
      }),
    ).toEqual(['a.log', 'b.log'])
    expect(
      logFileNames({
        ...DOCUMENT,
        logFiles: [],
        steps: [{ stepId: 'p#1', state: 'done', logFile: 'logs/p#1.log' }],
      }),
    ).toEqual(['logs/p#1.log'])
  })
})

describe('debugSides', () => {
  it('falls back to the legacy exchange as the after side', () => {
    const legacy = {
      runId: 'r',
      pipelineId: 'p',
      stepIndex: 1,
      at: '2026-01-01T00:00:00.000Z',
      exchange: DEBUG_EXCHANGE,
    }
    expect(debugSides(legacy).after).toBe(DEBUG_EXCHANGE)
    expect(debugSides(legacy).before).toBeUndefined()
  })

  it('keeps the explicit before/after pair', () => {
    const pair = {
      runId: 'r',
      pipelineId: 'p',
      stepIndex: 2,
      at: '2026-01-01T00:00:00.000Z',
      before: DEBUG_EXCHANGE,
      after: { ...DEBUG_EXCHANGE, id: 'after' },
      exchange: { ...DEBUG_EXCHANGE, id: 'legacy' },
    }
    expect(debugSides(pair).before?.id).toBe('exchange-1')
    expect(debugSides(pair).after?.id).toBe('after')
  })
})

describe('inspectToRunExplain', () => {
  function explainDoc(): InspectDocument {
    return {
      ...DOCUMENT,
      pipelineFile: 'pipelines/demo.ts',
      logFiles: ['logs/source.log', 'logs/tool.log'],
      steps: [
        { stepId: 'source', state: 'done', durationMs: 12, logFile: 'logs/source.log' },
        { stepId: 'tool', state: 'paused', durationMs: 1_200, logFile: 'logs/tool.log' },
      ],
      debug: {
        runId: 'abcdef12-3456',
        pipelineId: 'demo-pipe',
        stepIndex: 2,
        step: 'tool',
        durationMs: 1_200,
        before: DEBUG_EXCHANGE,
        after: { ...DEBUG_EXCHANGE, id: 'exchange-after' },
        at: '2026-01-01T00:00:06.000Z',
      },
    }
  }

  it('renders run facts, per-step blocks and the paused exchanges', () => {
    const text = inspectToRunExplain(explainDoc(), { now: Date.parse('2026-01-01T00:01:04.000Z') })

    expect(text).toContain('# Run explain & inspect — abcdef12')
    expect(text).toContain('**Pipeline file:** pipelines/demo.ts')
    expect(text).toContain('**Checkpoint:** 1/2 steps done · 1 failed')
    expect(text).toContain('**Log files:** logs/source.log, logs/tool.log')
    expect(text).toContain('## Step 1 — source')
    expect(text).toContain('**state:** done · **duration:** 12ms')
    expect(text).toContain('  - **tool** (`tool` · step) — failed · 1s')
    expect(text).toContain('    - error: boom')
    expect(text).toContain('    - log: logs/tool.log')
    expect(text).toContain('**Input (before)**')
    expect(text).toContain('exchange-1')
    expect(text).toContain('exchange-after')
    expect(text).toContain('## Checkpoint tree')
  })

  it('keeps dead letters and the log tail out of the inspect report', () => {
    const text = inspectToRunExplain(explainDoc())

    expect(text).not.toContain('Dead letters')
    expect(text).not.toContain('bad envelope')
    expect(text).not.toContain('[ERROR] boom')
    expect(text).not.toContain('## Log tail')
  })

  it('renders sizes, meta keys and nested steps indented under their parent', () => {
    const doc = explainDoc()
    doc.trace = [
      {
        stepId: 'batch',
        name: 'batch',
        index: 1,
        type: 'subflow',
        state: 'done',
        durationMs: 900,
        before: DEBUG_EXCHANGE,
        after: { ...DEBUG_EXCHANGE, id: 'batch-out', item: ['a', 'b'] },
      },
      {
        stepId: 'batch-child',
        name: 'wordCounter',
        index: 2,
        type: 'tool',
        state: 'done',
        durationMs: 300,
        before: DEBUG_EXCHANGE,
        after: DEBUG_EXCHANGE,
      },
    ]
    doc.checkpoint = {
      stepId: 'batch',
      state: 'done',
      children: [{ stepId: 'batch-child', state: 'done', logFile: 'logs/batch-child.log' }],
    }
    doc.logFiles = [{ name: 'batch-child.log', lines: 3, bytes: 512 }]

    const text = inspectToRunExplain(doc)

    expect(text).toContain('## Step 1 — batch')
    expect(text).toContain('- input: `exchange-1` · 1 item · 16 chars / 16 B · meta: chapterId')
    expect(text).toMatch(/- output: `batch-out` · 2 items · \d+ chars \/ \d+ B · meta: chapterId/)
    expect(text).toContain('  - **wordCounter** (`batch-child` · tool) — done · 300ms')
    expect(text).toContain('    - log: batch-child.log (3 lines, 512 B)')
  })

  it('includes the pipeline explanation when it is available', () => {
    const text = inspectToRunExplain(explainDoc(), {
      explanation: {
        schemaVersion: 1,
        command: 'explain',
        file: 'pipelines/demo.ts',
        project: { name: 'demo', root: '/demo' },
        runnable: {
          kind: 'pipeline',
          id: 'demo',
          pipelineCount: 1,
          pipelines: [
            {
              id: 'demo',
              retry: { max: 3, backoffMs: 100, strategy: 'exponential' },
              onError: 'fail',
              stepCount: 1,
              steps: [
                {
                  index: 1,
                  type: 'tool',
                  name: 'wordCounter',
                  stepIdName: 'word-counter',
                  stepIdPattern: 'tool-word-counter-1',
                  description: 'Counts words per chapter.',
                  cardinality: '1 → 1',
                  uri: 'filter://word-counter',
                },
              ],
            },
          ],
        },
        defaults: {
          retry: { max: 3, backoffMs: 100, strategy: 'exponential' },
          onError: 'fail',
          concurrency: 4,
        },
        defaultsNote: 'Defaults come from mt.json.',
        warnings: [],
      },
    })

    expect(text).toContain('## Pipeline explanation')
    expect(text).toContain('**File:** `pipelines/demo.ts`')
    expect(text).toContain('Counts words per chapter.')
    expect(text).toContain('1 → 1')
  })

  it('degrades to runtime only with a one-line notice when explain fails', () => {
    const text = inspectToRunExplain(explainDoc(), {
      explanationError: 'HTTP 500',
    })

    expect(text).toContain('Pipeline explanation unavailable: HTTP 500')
    expect(text).toContain('## Steps')
    expect(text).toContain('## Step 1 — source')
  })
})

const TRACE_DOC: InspectDocument = {
  ...DOCUMENT,
  checkpoint: { stepId: 'source', state: 'done' },
  steps: undefined,
  trace: [
    {
      stepId: 'source',
      name: 'source',
      index: 1,
      type: 'source',
      state: 'done',
      startedAt: '2026-01-01T00:00:00.000Z',
      endedAt: '2026-01-01T00:00:01.250Z',
      durationMs: 1250,
      before: DEBUG_EXCHANGE,
      after: { ...DEBUG_EXCHANGE, id: 'exchange-after' },
    },
    {
      stepId: 'tool',
      name: 'wordCounter',
      index: 2,
      type: 'tool',
      state: 'failed',
      durationMs: 40,
      error: 'boom',
    },
  ],
}

describe('trace fallback and merged logs', () => {
  it('rebuilds step timings from the trace when the checkpoint only has a root', () => {
    const rows = stepTimings(TRACE_DOC)
    expect(rows.map((row) => row.stepId)).toEqual(['source', 'tool'])
    expect(rows[0]?.finishedAt).toBe('2026-01-01T00:00:01.250Z')
    expect(rows[0]?.durationMs).toBe(1250)
    expect(rows[1]?.error).toBe('boom')
    expect(traceStepRows(TRACE_DOC)).toHaveLength(2)
  })

  it('keeps the rich checkpoint tree over the trace rows', () => {
    const rows = stepTimings({ ...TRACE_DOC, checkpoint: DOCUMENT.checkpoint })
    expect(rows.map((row) => row.stepId)).toEqual(['source', 'tool'])
    expect(rows[1]?.state).toBe('failed')
  })

  it('maps trace states into the flow overlay and finds a row by id', () => {
    expect(runStateMap(TRACE_DOC)).toMatchObject({ source: 'done', tool: 'failed' })
    expect(traceRowFor(TRACE_DOC, 'tool')?.name).toBe('wordCounter')
    expect(traceRowFor(TRACE_DOC, 'lane::tool')?.stepId).toBe('tool')
    expect(traceRowFor(TRACE_DOC, 'missing')).toBeUndefined()
  })

  it('concatenates inline log files with --- dividers and filters each body', () => {
    const doc: InspectDocument = {
      ...DOCUMENT,
      logFiles: [
        { name: 'a.log', lines: 2, bytes: 10, content: '[INFO] one\n[INFO] two' },
        { name: 'b.log', lines: 1, bytes: 5, content: '[ERROR] boom' },
      ],
    }
    expect(mergedLogText(doc)).toBe('[INFO] one\n[INFO] two\n---\n[ERROR] boom')
    expect(mergedLogText(doc, 'boom')).toBe('\n---\n[ERROR] boom')
    expect(logFileContents(doc).map((file) => file.name)).toEqual(['a.log', 'b.log'])
  })

  it('falls back to the aggregated log tail when no file body is inlined', () => {
    const doc: InspectDocument = {
      ...DOCUMENT,
      logFiles: [{ name: 'run.log', lines: 2, bytes: 9 }],
    }
    expect(logFileContents(doc)).toEqual([
      { name: 'run.log', content: '[INFO] start\n[ERROR] boom' },
    ])
    expect(mergedLogText(doc)).toBe('[INFO] start\n[ERROR] boom')
  })
})
