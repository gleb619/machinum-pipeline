import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Logger } from '@mt/core'
import { type QualityArtifact, THRESHOLDS } from '@mt/tools'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { bookSource } from '../lib/input.js'
import { BAD_FIXTURES, buildDirtyBook, identityMap } from './dirty-book.js'
import { CHAPTERS, SAMPLE_DIR, clean, run, writeFileAt } from './helpers.js'

const SCHEMA_DIR = join(CHAPTERS, 'schema')
const QUALITY_FILE = join(SCHEMA_DIR, 'quality.json')
const STATS_FILE = join(SCHEMA_DIR, 'stats.json')
const MAP_FILE = join(SCHEMA_DIR, 'chapter-map.json')
const SPLIT_DIR = join(CHAPTERS, 'split')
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
let artifact: QualityArtifact

function parse(text: string): QualityArtifact {
  return JSON.parse(text) as QualityArtifact
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function captureLogger(): Logger & { warnings: string[] } {
  const warnings: string[] = []
  return {
    warnings,
    info: () => undefined,
    warn: (message: string) => warnings.push(message),
    error: () => undefined,
    debug: () => undefined,
  }
}

beforeAll(async () => {
  await clean(QUALITY_FILE, STATS_FILE, MAP_FILE, SPLIT_DIR, SCHEMA_DIR, join(SAMPLE_DIR, '.mt'))
  run('01-normalization.ts', { pipeline: 'stats', timeout: 120_000 })
  run('01-normalization.ts', { pipeline: 'split', timeout: 120_000 })
  run('03-preparation.ts', { pipeline: 'quality', timeout: 120_000 })
  cleanRun = await readFile(QUALITY_FILE, 'utf-8')
  artifact = parse(cleanRun)
}, 300_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (dirtyRoot) await rm(dirtyRoot, { recursive: true, force: true })
  if (!hasFailure) {
    await clean(QUALITY_FILE, STATS_FILE, MAP_FILE, SPLIT_DIR, SCHEMA_DIR, join(SAMPLE_DIR, '.mt'))
  }
})

describe('quality gate', () => {
  it('passes book2: translate verdict, passRate >= 0.9, no hard chapter', () => {
    expect(artifact.version).toBe(1)
    expect(artifact.source).toBe('chapter://../../books/book2')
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
    expect(dirty.source).toBe(`chapter://${fixture.book}`)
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
    expect(schemaFiles).toEqual(['chapter-map.json', 'quality.json', 'stats.json'])
  })
})

describe('bookSource', () => {
  const originalCwd = process.cwd()

  const restore = (): void => {
    process.chdir(originalCwd)
    Reflect.deleteProperty(process.env, 'MT_FORCE_BRANCH')
  }

  /** Temp project whose mt.json keeps the sample's book alias and owns `chapters`. */
  async function branchFixture(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'mt-branch-'))
    await writeFileAt(
      join(root, 'mt.json'),
      `${JSON.stringify(
        {
          project: { name: 'mt-branch-fixture' },
          uris: {
            book2: 'chapter://../../books/book2',
            chapters: `md://${root}`,
            schema: `md://${join(root, 'schema')}`,
          },
        },
        null,
        2,
      )}\n`,
    )
    return root
  }

  it('returns BOOK2 for the identity/translate case', async () => {
    const root = await branchFixture()
    try {
      await writeFileAt(
        join(root, 'schema', 'quality.json'),
        `${JSON.stringify({ version: 1, verdict: 'translate' })}\n`,
      )
      await writeFileAt(join(root, 'schema', 'chapter-map.json'), identityMap(2))
      process.chdir(root)
      expect(bookSource()).toBe('chapter://../../books/book2')
    } finally {
      restore()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('returns chapters/clean for a preprocess verdict', async () => {
    const root = await branchFixture()
    try {
      await writeFileAt(
        join(root, 'schema', 'quality.json'),
        `${JSON.stringify({ version: 1, verdict: 'preprocess' })}\n`,
      )
      await writeFileAt(join(root, 'schema', 'chapter-map.json'), identityMap(2))
      process.chdir(root)
      expect(bookSource()).toBe('md://./chapters/clean')
    } finally {
      restore()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('honours MT_FORCE_BRANCH in both directions', async () => {
    const root = await branchFixture()
    try {
      await writeFileAt(
        join(root, 'schema', 'quality.json'),
        `${JSON.stringify({ version: 1, verdict: 'translate' })}\n`,
      )
      await writeFileAt(join(root, 'schema', 'chapter-map.json'), identityMap(2))
      process.chdir(root)

      process.env.MT_FORCE_BRANCH = 'preprocess'
      expect(bookSource()).toBe('md://./chapters/clean')
      process.env.MT_FORCE_BRANCH = 'translate'
      expect(bookSource()).toBe('chapter://../../books/book2')
    } finally {
      restore()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('falls back to BOOK2 with exactly one WARN when quality.json is missing', async () => {
    const root = await branchFixture()
    const logger = captureLogger()
    try {
      process.chdir(root)
      expect(bookSource(logger)).toBe('chapter://../../books/book2')
      expect(logger.warnings).toHaveLength(1)
      expect(logger.warnings[0]).toContain('quality.json missing')
    } finally {
      restore()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('returns the split directory when the split stage produced parts', async () => {
    const root = await branchFixture()
    try {
      await writeFileAt(
        join(root, 'schema', 'quality.json'),
        `${JSON.stringify({ version: 1, verdict: 'translate' })}\n`,
      )
      await writeFileAt(
        join(root, 'schema', 'chapter-map.json'),
        `${JSON.stringify({ '1': { orig: 1, part: 1, of: 2 }, '2': { orig: 1, part: 2, of: 2 } })}\n`,
      )
      process.chdir(root)
      expect(bookSource()).toBe(`md://${root}/split`)
    } finally {
      restore()
      await rm(root, { recursive: true, force: true })
    }
  })
})
