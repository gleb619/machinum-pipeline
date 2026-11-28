import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Glossary } from '../normalization/term-tagger.js'
import {
  type CandidateResult,
  appendCandidateReport,
  buildCandidateReport,
  hashPrompt,
  pickBest,
  readCandidateReport,
  scoreCandidate,
} from './scored-candidates.js'

const SOURCE = 'The old house stood at the end of the street.\nMara opened the door.'
const GOOD = 'Старый дом стоял в конце улицы.\nМара открыла дверь.'

function candidate(
  id: string,
  content: string,
  extra: Partial<CandidateResult> = {},
): CandidateResult {
  return {
    id,
    tool: 'translate',
    model: 'mock',
    content,
    latencyMs: 10,
    completionTokens: 20,
    ...extra,
  }
}

const translate = { stage: 'translate' as const, source: SOURCE }

describe('pickBest hard gates', () => {
  it('accepts a perfect reply', () => {
    const result = pickBest([candidate('good', GOOD)], translate)
    expect(result.winner?.id).toBe('good')
    expect(result.rejected).toEqual([])
    expect(result.ranking[0]?.score).toBeGreaterThan(0.5)
    expect(result.ranking[0]?.hardGates).toEqual([])
  })

  it('rejects a reply that drops a source line', () => {
    const dropped = candidate('dropped', 'Старый дом стоял в конце улицы.')
    const result = pickBest([dropped, candidate('good', GOOD)], translate)
    expect(result.winner?.id).toBe('good')
    expect(result.rejected).toEqual([{ id: 'dropped', reason: 'line-count' }])
  })

  it('rejects a Han character inside otherwise Russian prose', () => {
    const han = candidate('han', 'Старый 板甲 дом стоял в конце улицы.\nМара открыла дверь.')
    const result = pickBest([han, candidate('good', GOOD)], translate)
    expect(result.winner?.id).toBe('good')
    expect(result.rejected).toEqual([{ id: 'han', reason: 'foreign-script' }])
  })

  it('rejects leaked <terms> markup', () => {
    const leaked = candidate('leaked', '<terms>old</terms>\nМара открыла дверь.')
    const result = pickBest([leaked, candidate('good', GOOD)], translate)
    expect(result.winner?.id).toBe('good')
    expect(result.rejected).toEqual([{ id: 'leaked', reason: 'metadata-residue' }])
  })

  it('rejects a reply truncated by the token limit', () => {
    const truncated = candidate('truncated', GOOD, { finishReason: 'length' })
    const result = pickBest([truncated, candidate('good', GOOD)], translate)
    expect(result.winner?.id).toBe('good')
    expect(result.rejected).toEqual([{ id: 'truncated', reason: 'finish-reason-length' }])
  })

  it('rejects an empty reply and a failed candidate', () => {
    const empty = candidate('empty', '   ')
    const failed = candidate('failed', '', { error: 'offline' })
    const result = pickBest([empty, failed, candidate('good', GOOD)], translate)
    expect(result.winner?.id).toBe('good')
    expect(result.rejected).toEqual([
      { id: 'empty', reason: 'empty' },
      { id: 'failed', reason: 'error' },
    ])
  })
})

describe('soft scoring', () => {
  const glossary: Glossary = {
    terms: [
      {
        id: 'nadya',
        term: 'Nadya',
        type: 'character',
        count: 1,
        firstChapter: 1,
        ru: 'Надя',
        aliases: [],
      },
    ],
  }

  it('prefers the pinned glossary name over a drifting variant', () => {
    const source = 'Nadya went home.'
    const pinned = candidate('pinned', 'Надя пошла домой.')
    const drift = candidate('drift', 'Надия пошла домой.')
    const options = { stage: 'translate' as const, source, glossary }
    const result = pickBest([drift, pinned], options)

    expect(result.winner?.id).toBe('pinned')
    expect(result.rejected).toEqual([{ id: 'drift', reason: 'lower-score' }])

    const pinnedScore = scoreCandidate(pinned, options)
    const driftScore = scoreCandidate(drift, options)
    expect(pinnedScore.components.glossary).toBe(1)
    expect(driftScore.components.glossary).toBe(0)
    expect(pinnedScore.score).toBeGreaterThan(driftScore.score)
  })

  it('counts an inflected glossary form as a pinned hit', () => {
    const source = 'The bag lay by the door. Nadya arrived.'
    const mixedGlossary: Glossary = {
      terms: [
        {
          id: 'bag',
          term: 'bag',
          type: 'item',
          count: 1,
          firstChapter: 1,
          ru: 'Сумка',
          aliases: [],
        },
        {
          id: 'nadya',
          term: 'Nadya',
          type: 'character',
          count: 1,
          firstChapter: 1,
          ru: 'Надя',
          aliases: [],
        },
      ],
    }
    const scored = scoreCandidate(candidate('inflected', 'Сумки лежали у двери. Надия пришла.'), {
      stage: 'translate',
      source,
      glossary: mixedGlossary,
    })
    expect(scored.components.glossary).toBe(0.5)
  })

  it('penalises repetition without rejecting the reply', () => {
    const monotone =
      'Мара открыла дверь. Мара открыла дверь. Мара открыла дверь. Мара открыла дверь. Мара открыла дверь. Мара открыла дверь. Мара открыла дверь.'
    const repeated = scoreCandidate(candidate('r', monotone), {
      stage: 'translate',
      source: 'Mara opened the door.',
    })
    expect(repeated.eligible).toBe(true)
    expect(repeated.components.repetition).toBeLessThan(1)
  })
})

describe('determinism', () => {
  it('returns the same winner for the same candidates in any order', () => {
    const a = candidate('a', GOOD)
    const b = candidate('b', 'Старый дом стоял у конца улицы.\nМара открыла дверь.')
    const c = candidate('c', GOOD, { latencyMs: 40 })

    const first = pickBest([a, b, c], translate)
    const second = pickBest([c, b, a], translate)

    expect(second.winner?.id).toBe(first.winner?.id)
    expect(second.rejected.map((row) => row.id).sort()).toEqual(
      first.rejected.map((row) => row.id).sort(),
    )
  })

  it('uses latency and then id as tie-breaks', () => {
    const slow = candidate('slow', GOOD, { latencyMs: 500 })
    const fast = candidate('fast', GOOD, { latencyMs: 5 })
    expect(pickBest([slow, fast], translate).winner?.id).toBe('fast')

    const b = candidate('b', GOOD)
    const a = candidate('a', GOOD)
    expect(pickBest([b, a], translate).winner?.id).toBe('a')
  })
})

describe('candidate report', () => {
  let dir: string | undefined

  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  it('appends one JSONL line per call and reads them back', () => {
    dir = mkdtempSync(join(tmpdir(), 'mt-candidates-'))
    const path = join(dir, '.mt', 'candidates.jsonl')
    const candidates = [candidate('good', GOOD), candidate('bad', 'одна строка')]
    const result = pickBest(candidates, translate)
    const entry = buildCandidateReport(candidates, result, {
      stage: 'translate',
      chapter: 2,
      promptHash: hashPrompt(SOURCE),
    })

    appendCandidateReport(path, entry)
    appendCandidateReport(path, { ...entry, winner: 'good', scoreGap: 0 })

    const rows = readCandidateReport(path)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual(entry)
    expect(rows[0]?.candidates.map((row) => row.id)).toEqual(['good', 'bad'])
    expect(rows[0]?.candidates[1]?.hardGates).toEqual(['line-count'])
    expect(rows[0]?.winner).toBe('good')
    expect(rows[0]?.scoreGap).toBeGreaterThan(0)
    expect(readCandidateReport(join(dir, 'missing.jsonl'))).toEqual([])
  })
})
