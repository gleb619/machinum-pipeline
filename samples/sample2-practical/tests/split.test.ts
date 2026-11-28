import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChapterMapEntry } from '@mt/tools'
import { type StatsArtifact, chapterBodyOf } from '@mt/tools'
import { chapterNumberOf } from '@mt/tools'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { hasSplit, qualitySourceUri } from '../lib/config.js'
import { CHAPTERS, SAMPLE_DIR, clean, run, writeFileAt } from './helpers.js'

const SCHEMA_DIR = join(CHAPTERS, 'schema')
const STATS_FILE = join(SCHEMA_DIR, 'stats.json')
const MAP_FILE = join(SCHEMA_DIR, 'chapter-map.json')
const SPLIT_DIR = join(CHAPTERS, 'split')
const BOOK_DIR = join(SAMPLE_DIR, '..', '..', 'books', 'book2')
const CHAPTER_COUNT = 21
/** A middle chapter, so the split shifts every chapter after it — renumbering, not appending. */
const FIXTURE_ORIG = 3

type ChapterMap = Record<string, ChapterMapEntry>
type MappedEntry = { id: number } & ChapterMapEntry

let hasFailure = false
let identityMap = ''
let fixtureRoot = ''
let fixtureBook = ''
let fixtureOut = ''

function parseMap(text: string): ChapterMap {
  return JSON.parse(text) as ChapterMap
}

function mappedEntries(map: ChapterMap): MappedEntry[] {
  return Object.entries(map).map(([id, entry]) => ({ id: Number(id), ...entry }))
}

function groupByOrigin(entries: readonly MappedEntry[]): Map<number, MappedEntry[]> {
  const groups = new Map<number, MappedEntry[]>()
  for (const entry of entries) {
    const list = groups.get(entry.orig) ?? []
    list.push(entry)
    groups.set(entry.orig, list)
  }
  return groups
}

/** sha256 of every file under `dir` (fork-free determinism check across a rerun). */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {}
  async function walk(relative: string): Promise<void> {
    const entries = await readdir(join(dir, relative), { withFileTypes: true })
    for (const entry of entries) {
      const path = join(relative, entry.name)
      if (entry.isDirectory()) {
        await walk(path)
      } else {
        hashes[path] = createHash('sha256')
          .update(await readFile(join(dir, path)))
          .digest('hex')
      }
    }
  }
  await walk('')
  return hashes
}

/**
 * Synthetic book: the 21 real book2 chapters with chapter 3's body replaced by three copies
 * under one heading (~3× the mean), so the 1.5×-mean rule has something to split. Keeping it in
 * the middle means the renumbered ids of chapters 4..21 shift, which is the case the identity
 * book cannot exercise. Created and removed inside this test file, never committed.
 */
async function buildFixture(): Promise<void> {
  fixtureRoot = await mkdtemp(join(tmpdir(), 'mt-split-'))
  fixtureBook = join(fixtureRoot, 'book')
  fixtureOut = join(fixtureRoot, 'out')
  // `NODE_OPTIONS=--import tsx` resolves from the run cwd, so the fixture needs `tsx`.
  await symlink(join(SAMPLE_DIR, 'node_modules'), join(fixtureRoot, 'node_modules'), 'dir')

  for (let n = 1; n <= CHAPTER_COUNT; n++) {
    const source = await readFile(join(BOOK_DIR, `chapter-${n}.en.md`), 'utf-8')
    if (n !== FIXTURE_ORIG) {
      await writeFileAt(join(fixtureBook, `chapter${n}.en.md`), source)
      continue
    }
    const tripled = [chapterBodyOf(source), chapterBodyOf(source), chapterBodyOf(source)].join(
      '\n\n',
    )
    await writeFileAt(
      join(fixtureBook, `chapter${FIXTURE_ORIG}.en.md`),
      `# Chapter ${FIXTURE_ORIG}: Giant\n\n${tripled}\n`,
    )
  }
  await writeFileAt(
    join(fixtureRoot, 'mt.json'),
    `${JSON.stringify(
      {
        project: { name: 'mt-split-fixture' },
        uris: {
          book2: `chapter://${fixtureBook}`,
          chapters: `md://${fixtureOut}`,
          schema: `md://${join(fixtureOut, 'schema')}`,
        },
      },
      null,
      2,
    )}\n`,
  )
}

/** The real stats stage, so `oversize` comes from the pipeline rather than a test-side helper. */
function runStatsFixture(): void {
  run(join(SAMPLE_DIR, 'pipelines', '01-normalization.ts'), {
    pipeline: 'stats',
    cwd: fixtureRoot,
    timeout: 120_000,
  })
}

function runFixture(): void {
  run(join(SAMPLE_DIR, 'pipelines', '01-normalization.ts'), {
    pipeline: 'split',
    cwd: fixtureRoot,
    timeout: 120_000,
  })
}

beforeAll(async () => {
  await clean(STATS_FILE, MAP_FILE, SPLIT_DIR, join(SAMPLE_DIR, '.mt'))
  run('01-normalization.ts', { pipeline: 'stats', timeout: 120_000 })
  run('01-normalization.ts', { pipeline: 'split', timeout: 120_000 })
  identityMap = await readFile(MAP_FILE, 'utf-8')

  await buildFixture()
  runStatsFixture()
  runFixture()
}, 240_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true })
  if (!hasFailure) await clean(STATS_FILE, MAP_FILE, SPLIT_DIR, join(SAMPLE_DIR, '.mt'))
})

describe('split', () => {
  it('keeps book2 whole: identity map, no split copies', () => {
    const map = parseMap(identityMap)
    expect(Object.keys(map)).toHaveLength(CHAPTER_COUNT)
    for (let n = 1; n <= CHAPTER_COUNT; n++) {
      expect(map[String(n)]).toEqual({ orig: n, part: 1, of: 1 })
    }
    expect(existsSync(SPLIT_DIR)).toBe(false)
  })

  it('reruns byte-identically', async () => {
    run('01-normalization.ts', { pipeline: 'split', timeout: 120_000 })
    expect(await readFile(MAP_FILE, 'utf-8')).toBe(identityMap)
    expect(existsSync(SPLIT_DIR)).toBe(false)
  })

  it('splits a middle oversized chapter and renumbers the rest of the book', async () => {
    const stats = JSON.parse(
      await readFile(join(fixtureOut, 'schema', 'stats.json'), 'utf-8'),
    ) as StatsArtifact
    expect(stats.oversize).toEqual([FIXTURE_ORIG])

    const entries = mappedEntries(
      parseMap(await readFile(join(fixtureOut, 'schema', 'chapter-map.json'), 'utf-8')),
    )
    const total = entries.length
    expect(entries.map((entry) => entry.id)).toEqual([...Array(total)].map((_, i) => i + 1))

    const byOrigin = groupByOrigin(entries)
    expect([...byOrigin.keys()].sort((left, right) => left - right)).toEqual(
      [...Array(CHAPTER_COUNT)].map((_, i) => i + 1),
    )

    const oversized = byOrigin.get(FIXTURE_ORIG) ?? []
    const parts = oversized.length
    expect(parts).toBeGreaterThanOrEqual(2)
    expect(oversized.map((entry) => entry.part)).toEqual(oversized.map((_, i) => i + 1))
    expect(oversized.every((entry) => entry.of === parts)).toBe(true)
    expect(oversized.map((entry) => entry.id)).toEqual(
      Array.from({ length: parts }, (_, index) => FIXTURE_ORIG + index),
    )
    expect(total).toBe(CHAPTER_COUNT + parts - 1)

    // The source was split in the middle: every later chapter moved down by `parts - 1`.
    for (let orig = FIXTURE_ORIG + 1; orig <= CHAPTER_COUNT; orig++) {
      const shifted = byOrigin.get(orig) ?? []
      expect(shifted).toHaveLength(1)
      expect(shifted[0]?.id).toBe(orig + parts - 1)
    }

    // ids contiguous per source chapter, ascending with the source numbering
    let next = 1
    for (const origin of [...byOrigin.keys()].sort((left, right) => left - right)) {
      const originParts = byOrigin.get(origin) ?? []
      expect(originParts.map((entry) => entry.part)).toEqual(originParts.map((_, i) => i + 1))
      expect(originParts.every((entry) => entry.of === originParts.length)).toBe(true)
      expect(originParts.map((entry) => entry.id)).toEqual(originParts.map((_, i) => next + i))
      next += originParts.length
    }

    const files = (await readdir(join(fixtureOut, 'split'))).sort(
      (left, right) => Number(left.replace(/\D/g, '')) - Number(right.replace(/\D/g, '')),
    )
    expect(files).toEqual([...Array(total)].map((_, i) => `chapter${i + 1}.md`))
    for (const entry of entries) {
      const markdown = await readFile(join(fixtureOut, 'split', `chapter${entry.id}.md`), 'utf-8')
      expect(chapterNumberOf(markdown, 0)).toBe(entry.id)
      const heading = /^#[ \t]+([^\r\n]*)/m.exec(markdown)?.[1]?.trim()
      if (entry.of > 1) {
        expect(heading).toBe(`Chapter ${entry.id}: Giant (part ${entry.part}/${entry.of})`)
      } else {
        expect(heading).not.toContain('(part ')
      }
    }

    // the fixture run must not touch the real sample artefacts
    expect(await readFile(MAP_FILE, 'utf-8')).toBe(identityMap)
  })

  it('routes downstream stages to the split directory after a split', () => {
    const previous = process.env.MT_PROJECT_ROOT
    process.env.MT_PROJECT_ROOT = fixtureRoot
    try {
      expect(hasSplit()).toBe(true)
      expect(qualitySourceUri()).toBe(`md://${join(fixtureOut, 'split')}`)
    } finally {
      if (previous === undefined) Reflect.deleteProperty(process.env, 'MT_PROJECT_ROOT')
      else process.env.MT_PROJECT_ROOT = previous
    }
  })

  it('reruns a split fixture byte-identically', async () => {
    const before = await snapshot(fixtureOut)
    runFixture()
    expect(await snapshot(fixtureOut)).toEqual(before)
  })
})
