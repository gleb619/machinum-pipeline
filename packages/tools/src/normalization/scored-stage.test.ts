import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SqliteMetricsStore, type ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import type { CacheLike } from '../core/llm-client.js'
import type { ChatCompletionInput, ChatCompletionOutput } from '../core/openrouter-tool.js'
import type { CandidateReportEntry } from '../quality/scored-candidates.js'
import {
  type CandidateSpec,
  type ScoredMetricRow,
  createScoredLlmStage,
  defaultScoredMetricSink,
  resolveScoredBudget,
  scoreCandidateReply,
  scoredEnabled,
} from './scored-stage.js'

const noop = () => {}

function ctxWith(env: Record<string, string> = {}): ToolContext {
  return {
    run: {
      runId: 'run-1',
      pipelineId: 'pipeline-1',
      global: { project: { root: '/tmp/mt-scored-test' }, settings: {}, env },
      logger: { info: noop, warn: noop, error: noop, debug: noop },
    },
    step: { stepId: 'step-1' },
  } as unknown as ToolContext
}

const sink = { record: (_rows: readonly ScoredMetricRow[]) => noop() }

const xml = (lines: readonly string[]): string =>
  lines
    .map((line, i) => `<result><id>${i + 1}</id><translated>${line}</translated></result>`)
    .join('\n')

const reply =
  (content: string) =>
  async (_input: ChatCompletionInput): Promise<ChatCompletionOutput> => ({
    content,
    model: 'm',
    tokens: 12,
    promptTokens: 8,
    completionTokens: 4,
  })

function stageWith(
  candidates: CandidateSpec[],
  build: (
    candidate: CandidateSpec,
  ) => (input: ChatCompletionInput) => Promise<ChatCompletionOutput>,
  extra: Partial<Parameters<typeof createScoredLlmStage>[0]> = {},
) {
  const calls: string[] = []
  return {
    calls,
    stage: createScoredLlmStage({
      stage: 'translate',
      candidates,
      buildCall: (candidate) => (input) => {
        calls.push(candidate.id)
        return build(candidate)(input)
      },
      metricsSink: sink,
      reportPath: false,
      ...extra,
    }),
  }
}

describe('scored stage config', () => {
  it('is off unless MT_SCORED says otherwise', () => {
    expect(scoredEnabled({})).toBe(false)
    expect(scoredEnabled({ MT_SCORED: '0' })).toBe(false)
    expect(scoredEnabled({ MT_SCORED: '1' })).toBe(true)
    expect(scoredEnabled({ MT_SCORED: 'on' })).toBe(true)
  })

  it('defaults to 2 candidates and clamps the cap at 3', () => {
    expect(resolveScoredBudget({})).toEqual({ maxCandidates: 2, minGap: 0.05 })
    expect(resolveScoredBudget({ MT_SCORED_MAX_CANDIDATES: '9' }).maxCandidates).toBe(3)
    expect(resolveScoredBudget({ MT_SCORED_MAX_CANDIDATES: '1' }).maxCandidates).toBe(1)
    expect(resolveScoredBudget({ MT_SCORED_MIN_GAP: '0.2' }).minGap).toBe(0.2)
    expect(resolveScoredBudget({ MT_SCORED_TIMEOUT_MS: '1500' }).timeoutMs).toBe(1500)
  })

  it('scores a valid reply above a foreign-script one', () => {
    const source = 'First line.\nSecond line.'
    const good = scoreCandidateReply(xml(['Первая строка.', 'Вторая строка.']), { source })
    const bad = scoreCandidateReply(xml(['第一行', '第二行']), { source })
    expect(good.score).toBeGreaterThan(0.5)
    expect(bad.score).toBe(0)
    expect(bad.findings).toContain('foreign-script')
  })
})

describe('createScoredLlmStage', () => {
  const candidates: CandidateSpec[] = [{ id: 'a' }, { id: 'b' }]

  it('picks the higher-scored candidate', async () => {
    const { stage } = stageWith(
      candidates,
      (candidate) => reply(xml(candidate.id === 'a' ? ['Слабо.'] : ['Сильно.'])),
      { score: (content) => ({ score: content.includes('Сильно') ? 0.9 : 0.4, findings: [] }) },
    )
    const result = await stage.ask('s', 'u', ctxWith(), { source: 'Strong.' })
    expect(result?.winnerLabel).toBe('b')
    expect(result?.score).toBe(0.9)
    expect(result?.of).toBe(2)
    expect(result?.gapTooSmall).toBe(false)
  })

  it('keeps the first candidate when the gap is a coin flip', async () => {
    const { stage } = stageWith(candidates, () => reply(xml(['Одинаково.'])), {
      score: () => ({ score: 0.8, findings: [] }),
    })
    const result = await stage.ask('s', 'u', ctxWith(), { source: 'Same.' })
    expect(result?.winnerLabel).toBe('a')
    expect(result?.gapTooSmall).toBe(true)
  })

  it('writes one preference-report line per fan-out call', async () => {
    const reportPath = join(mkdtempSync(join(tmpdir(), 'mt-scored-report-')), 'report.jsonl')
    const { stage } = stageWith(
      candidates,
      (candidate) =>
        reply(xml(candidate.id === 'a' ? ['Первая.', 'Вторая.'] : ['Вторая.', 'Вторая.'])),
      { reportPath },
    )
    const result = await stage.ask('SYS', 'USER', ctxWith(), {
      source: 'First.\nSecond.',
      chapter: 4,
    })
    expect(result?.winnerLabel).toBe('a')

    const lines = readFileSync(reportPath, 'utf-8').trim().split('\n')
    expect(lines).toHaveLength(1)
    const entry = JSON.parse(lines[0] as string) as CandidateReportEntry
    expect(entry.stage).toBe('translate')
    expect(entry.chapter).toBe(4)
    expect(entry.prompt).toEqual({ system: 'SYS', user: 'USER' })
    expect(entry.promptHash).toMatch(/^[0-9a-f]{64}$/)
    expect(entry.winner).toBe('a')
    expect(entry.scoreGap).toBeGreaterThan(0)
    expect(entry.candidates.map((row) => row.content)).toEqual([
      xml(['Первая.', 'Вторая.']),
      xml(['Вторая.', 'Вторая.']),
    ])
  })

  it('still returns the surviving candidate when the other errors', async () => {
    const { stage } = stageWith(
      candidates,
      (candidate) =>
        candidate.id === 'a'
          ? async () => {
              throw new Error('boom')
            }
          : reply(xml(['Работает.'])),
      { score: () => ({ score: 0.7, findings: [] }) },
    )
    const result = await stage.ask('s', 'u', ctxWith(), { source: 'Works.' })
    expect(result?.winnerLabel).toBe('b')
    expect(result?.results.find((r) => r.candidate.id === 'a')?.outcome).toBe('error')
  })

  it('returns undefined when every candidate fails so the caller keeps the old path', async () => {
    const { stage } = stageWith(candidates, () => async () => {
      throw new Error('offline')
    })
    const result = await stage.ask('s', 'u', ctxWith(), { source: 'x' })
    expect(result).toBeUndefined()
  })

  it('records one metric row per candidate', async () => {
    const rows: ScoredMetricRow[] = []
    const { stage } = stageWith(
      candidates,
      (candidate) => reply(xml(candidate.id === 'a' ? ['Первый.'] : ['Второй.'])),
      { metricsSink: { record: (batch) => rows.push(...batch) } },
    )
    await stage.ask('s', 'u', ctxWith(), { source: 'One.\nTwo.' })
    expect(rows.map((row) => row.candidateId)).toEqual(['a', 'b'])
    expect(rows.every((row) => row.tokens === 12)).toBe(true)
  })

  it('never exceeds MT_SCORED_MAX_CANDIDATES', async () => {
    const three: CandidateSpec[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const { stage, calls } = stageWith(three, () => reply(xml(['Строка.'])), {
      maxCandidates: 2,
    })
    await stage.ask('s', 'u', ctxWith(), { source: 'Line.' })
    expect(calls).toEqual(['a', 'b'])
  })
})

class MemoryCache implements CacheLike {
  readonly store = new Map<string, unknown>()
  sets = 0

  computeKey(options: { toolName: string; version: string; input: unknown }): string {
    return JSON.stringify(options)
  }

  async get<T>(key: string): Promise<T | undefined> {
    return this.store.get(key) as T | undefined
  }

  async set<T>(
    key: string,
    _options: { toolName: string; version: string; input: unknown },
    value: T,
  ): Promise<void> {
    this.sets += 1
    this.store.set(key, value)
  }
}

describe('scored stage cache', () => {
  it('keys one cache entry per candidate and serves a hit without re-asking', async () => {
    const candidates: CandidateSpec[] = [{ id: 'a' }, { id: 'b' }]
    const cache = new MemoryCache()
    const calls: string[] = []
    const stage = createScoredLlmStage({
      stage: 'translate',
      candidates,
      buildCall: (candidate) => (input) => {
        calls.push(candidate.id)
        return reply(xml([`Строка ${candidate.id}.`]))(input)
      },
      cache,
      cacheEnabled: true,
      score: () => ({ score: 1, findings: [] }),
      metricsSink: sink,
    })

    const ctx = ctxWith()
    const first = await stage.ask('s', 'u', ctx, { source: 'Line.', maxTokens: 64 })
    expect(first?.content).toContain('Строка a.')
    expect(cache.sets).toBe(2)
    expect(cache.store.size).toBe(2)
    expect(calls).toEqual(['a', 'b'])

    const second = await stage.ask('s', 'u', ctx, { source: 'Line.', maxTokens: 64 })
    expect(second?.content).toBe(first?.content)
    expect(calls).toEqual(['a', 'b'])
    expect(cache.sets).toBe(2)
    expect(second?.requests).toBe(0)
  })

  it('default sink persists one metrics_events row per candidate', async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'mt-scored-metrics-')), 'metrics.db')
    const ctx = ctxWith({ MT_METRICS: '1', MT_METRICS_DB: dbPath })
    const stage = createScoredLlmStage({
      stage: 'translate',
      candidates: [{ id: 'a' }, { id: 'b' }],
      buildCall: (candidate) => reply(xml([`Строка ${candidate.id}.`])),
      score: () => ({ score: 1, findings: [] }),
      metricsSink: defaultScoredMetricSink,
    })
    await stage.ask('s', 'u', ctx, { source: 'Line.', exchangeId: 'ex-1' })

    const store = SqliteMetricsStore.open(dbPath)
    try {
      const rows = store.queryEvents({ runId: 'run-1' })
      expect(rows.map((row) => row.candidateId)).toEqual(['a', 'b'])
      expect(rows.every((row) => row.tokens === 12 && row.score === 1)).toBe(true)
    } finally {
      store.close()
    }
  })

  it('does not serve candidate A cache to candidate B', async () => {
    const cache = new MemoryCache()
    const candidates: CandidateSpec[] = [{ id: 'a' }, { id: 'b' }]
    const stage = createScoredLlmStage({
      stage: 'translate',
      candidates,
      buildCall: (candidate) => reply(xml([`Ответ ${candidate.id}.`])),
      cache,
      cacheEnabled: true,
      metricsSink: sink,
    })
    const result = await stage.ask('s', 'u', ctxWith(), { source: 'Answer.', maxTokens: 64 })
    const byId = new Map(result?.results.map((r) => [r.candidate.id, r.content]))
    expect(byId.get('a')).toContain('Ответ a.')
    expect(byId.get('b')).toContain('Ответ b.')
  })
})
