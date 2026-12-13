import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type QualityArtifact,
  type QualitySignalsArtifact,
  THRESHOLDS,
  readChapterQualityFields,
} from '@mt/tools'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { BAD_FIXTURES, buildDirtyBook } from './dirty-book.js'
import { CHAPTERS, NORMALIZED_DIR, SAMPLE_DIR, clean, run } from './helpers.js'

const SCHEMA_DIR = join(CHAPTERS, 'schema')
const QUALITY_FILE = join(SCHEMA_DIR, 'quality.json')
const SIGNALS_FILE = join(SCHEMA_DIR, 'quality-signals.json')
const STATS_FILE = join(SCHEMA_DIR, 'stats.json')
const CHAPTER_COUNT = 21

/**
 * A backend that throws if it is ever used: the gate is CPU-only. Port 1 is closed, so any
 * resolved model or issued request would fail the run instead of passing silently.
 */
const NO_LLM_ENV = {
  MT_LLM_TOOL: 'router',
  MT_LLM_MODEL: 'stub:free',
  MT_ROUTER_URL: 'http://127.0.0.1:1',
}

let hasFailure = false
let dirtyRoot = ''
let cleanRun = ''
let normalizedFirst = ''
let normalizedAfter = ''
let artifact: QualityArtifact
let signals: QualitySignalsArtifact

function parse(text: string): QualityArtifact {
  return JSON.parse(text) as QualityArtifact
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

beforeAll(async () => {
  await clean(QUALITY_FILE, STATS_FILE, SCHEMA_DIR, join(SAMPLE_DIR, '.mt'))
  run('01-normalization.ts', { pipeline: 'stats', timeout: 120_000 })
  run('01-normalization.ts', { pipeline: 'split', timeout: 120_000 })
  run('01-normalization.ts', { pipeline: 'quality', timeout: 120_000 })
  normalizedFirst = await readFile(join(NORMALIZED_DIR, 'chapter1.md'), 'utf-8')
  signals = JSON.parse(await readFile(SIGNALS_FILE, 'utf-8')) as QualitySignalsArtifact
  run('03-preparation.ts', { pipeline: 'quality', timeout: 120_000 })
  normalizedAfter = await readFile(join(NORMALIZED_DIR, 'chapter1.md'), 'utf-8')
  cleanRun = await readFile(QUALITY_FILE, 'utf-8')
  artifact = parse(cleanRun)
}, 300_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (dirtyRoot) await rm(dirtyRoot, { recursive: true, force: true })
  if (!hasFailure) {
    await clean(QUALITY_FILE, STATS_FILE, SCHEMA_DIR, join(SAMPLE_DIR, '.mt'))
  }
})

describe('quality gate', () => {
  it('passes book2: translate verdict, passRate >= 0.9, no hard chapter', () => {
    expect(artifact.version).toBe(1)
    // The gate measures the canonical normalized book, never the authored one.
    expect(artifact.source).toBe('chapter://./chapters/normalized')
    expect(artifact.verdict).toBe('translate')
    expect(artifact.summary.passRate).toBeGreaterThanOrEqual(THRESHOLDS.passRate)
    expect(artifact.summary.hard).toEqual([])
    expect(artifact.chapters).toHaveLength(CHAPTER_COUNT)
    expect(artifact.chapters.map((chapter) => chapter.n)).toEqual(
      Array.from({ length: CHAPTER_COUNT }, (_, index) => index + 1),
    )
    expect(artifact.chapters.every((chapter) => chapter.pass)).toBe(true)
    expect(artifact.chapters.every((chapter) => chapter.reasons.length === 0)).toBe(true)
    expect(Math.max(...artifact.chapters.map((chapter) => chapter.per1kTypos))).toBeLessThanOrEqual(
      THRESHOLDS.typosPer1k,
    )
  })

  it('reports each number with at most two decimals', () => {
    for (const chapter of artifact.chapters) {
      for (const value of [
        chapter.per1kTypos,
        chapter.foreignPct,
        chapter.quotePct,
        chapter.tokPerWord,
      ]) {
        expect(value).toBe(round2(value))
      }
    }
    expect(artifact.summary.passRate).toBe(round2(artifact.summary.passRate))
  })

  it('reruns byte-identically without touching an LLM', async () => {
    const output = run('03-preparation.ts', {
      pipeline: 'quality',
      env: NO_LLM_ENV,
      timeout: 120_000,
    })
    expect(output).not.toMatch(/model=/)
    expect(await readFile(QUALITY_FILE, 'utf-8')).toBe(cleanRun)
  })

  it('keeps chapters/normalized byte-identical through both quality stages', () => {
    expect(normalizedFirst).toBe(normalizedAfter)
    expect(readChapterQualityFields(normalizedFirst)).toBeUndefined()
    expect(normalizedFirst).toMatch(/^---\nnumber: 1\nlanguage: en\n/)
    expect(normalizedFirst).not.toContain('\nquality:')
  })

  it('stores the CPU-only signals and the stats ratio in the schema sidecar', () => {
    expect(signals.chapters).toHaveLength(CHAPTER_COUNT)
    expect(signals.chapters.map((row) => row.n)).toEqual(
      Array.from({ length: CHAPTER_COUNT }, (_, index) => index + 1),
    )
    const first = signals.chapters[0]
    expect(first?.words).toBeGreaterThan(0)
    expect(first?.bodyChars).toBeGreaterThan(0)
    expect(first?.ratioToMean).toBeGreaterThan(0)
    expect(first?.forbidden).toBe(0)
    expect(first?.structure).toBe(0)
    expect(first?.leaks).toBe(0)
    expect(first?.foreignPct).toBe(0)
    expect(first?.quotePct).toBe(0)
    expect(first?.tokPerWord).toBeGreaterThan(0)
    // The proper-noun typo signal belongs to phase 03, not to the phase 01 pass.
    expect(first?.per1kTypos).toBeUndefined()
  })

  it('adds the proper-noun typo signal to quality.json, not to the chapter', () => {
    const first = artifact.chapters[0]
    for (const key of ['words', 'bodyChars', 'ratioToMean', 'tokPerWord'] as const) {
      expect(signals.chapters[0]?.[key], key).toBeGreaterThan(0)
    }
    expect(first?.per1kTypos).toBeGreaterThanOrEqual(0)
    expect(readChapterQualityFields(normalizedAfter)).toBeUndefined()
  })

  it('writes quality.json without reading stats.json', async () => {
    const saved = await readFile(STATS_FILE, 'utf-8')
    await rm(STATS_FILE)
    try {
      run('03-preparation.ts', { pipeline: 'quality', timeout: 120_000 })
      expect(await readFile(QUALITY_FILE, 'utf-8')).toBe(cleanRun)
    } finally {
      await writeFile(STATS_FILE, saved, 'utf-8')
    }
  })

  it('flags exactly the dirty chapters and sends the book to preprocess', async () => {
    const fixture = await buildDirtyBook()
    dirtyRoot = fixture.root
    run('03-preparation.ts', {
      pipeline: 'quality',
      cwd: dirtyRoot,
      timeout: 120_000,
    })
    const dirty = parse(await readFile(fixture.qualityFile, 'utf-8'))
    expect(dirty.verdict).toBe('preprocess')
    expect(dirty.source).toBe(`chapter://${fixture.normalizedDir}`)
    expect(dirty.chapters).toHaveLength(3 + BAD_FIXTURES.length)
    expect(dirty.summary.passRate).toBe(round2(1 / (3 + BAD_FIXTURES.length)))
    expect(dirty.summary.hard).toEqual([2, 6])

    const [first, second, third] = dirty.chapters
    expect(first?.n).toBe(1)
    expect(first?.pass).toBe(false)
    expect(first?.reasons).toContain('typos')
    expect(first?.reasons).toContain('quotes')
    expect(first?.per1kTypos).toBeGreaterThan(THRESHOLDS.typosPer1k)

    expect(second?.n).toBe(2)
    expect(second?.pass).toBe(false)
    expect(second?.forbidden).toBeGreaterThan(0)
    expect(second?.leaks).toBeGreaterThan(0)
    expect(second?.reasons).toContain('forbidden')
    expect(second?.reasons).toContain('leaks')

    expect(third?.n).toBe(3)
    expect(third?.pass).toBe(true)
    expect(third?.reasons).toEqual([])

    const bad = dirty.chapters.slice(3)
    for (const [index, fixture] of BAD_FIXTURES.entries()) {
      const chapter = bad[index]
      expect(chapter?.n, fixture.name).toBe(index + 4)
      expect(chapter?.pass, fixture.name).toBe(false)
      expect(chapter?.reasons, fixture.name).toContain(fixture.reason)
    }
    expect(bad[0]?.per1kTypos, 'mojibake typos').toBeGreaterThan(THRESHOLDS.typosPer1k)
    expect(bad[1]?.foreignPct, 'foreign script').toBeGreaterThan(THRESHOLDS.foreignPct)
    expect(bad[2]?.structure, 'duplicate paragraph').toBeGreaterThan(0)

    const schemaFiles = (await readdir(join(fixture.out, 'schema'))).sort()
    expect(schemaFiles).toEqual(['quality-signals.json', 'quality.json'])
  })
})
