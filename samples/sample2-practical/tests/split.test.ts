import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type StatsArtifact, chapterBodyOf, chapterNumberOf, readChapterDoc } from '@mt/tools'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CHAPTERS, SAMPLE_DIR, clean, run, writeFileAt } from './helpers.js'

const SCHEMA_DIR = join(CHAPTERS, 'schema')
const STATS_FILE = join(SCHEMA_DIR, 'stats.json')
const NORMALIZED_DIR = join(CHAPTERS, 'normalized')
const BOOK_DIR = join(SAMPLE_DIR, '..', '..', 'books', 'book2')
const CHAPTER_COUNT = 21
/** A middle chapter, so the split shifts every chapter after it — renumbering, not appending. */
const FIXTURE_ORIG = 3

interface NormalizedChapter {
  id: number
  markdown: string
  /** Body without the H1, so a shifted chapter can be found by its source body. */
  body: string
  heading: string
}

let hasFailure = false
let identitySnapshot: Record<string, string> = {}
let fixtureRoot = ''
let fixtureBook = ''
let fixtureOut = ''

function headingOf(markdown: string): string {
  return /^#[ \t]+([^\r\n]*)/m.exec(markdown)?.[1]?.trim() ?? ''
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/

/** The body below the normalized YAML frontmatter (a no-op without one). */
function withoutFrontmatter(markdown: string): string {
  return markdown.replace(FRONTMATTER, '')
}

/** Every `chapter<id>.md` under `dir`, ascending by id. */
async function readNormalized(dir: string): Promise<NormalizedChapter[]> {
  const files = (await readdir(dir)).filter((file) => /^chapter\d+\.md$/.test(file))
  const chapters = await Promise.all(
    files.map(async (file) => {
      const markdown = await readFile(join(dir, file), 'utf-8')
      const source = withoutFrontmatter(markdown)
      return {
        id: Number(/^chapter(\d+)\.md$/.exec(file)?.[1]),
        markdown,
        body: chapterBodyOf(source),
        heading: headingOf(source),
      }
    }),
  )
  return chapters.sort((left, right) => left.id - right.id)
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
  await clean(STATS_FILE, NORMALIZED_DIR, join(SAMPLE_DIR, '.mt'))
  run('01-normalization.ts', { pipeline: 'stats', timeout: 120_000 })
  run('01-normalization.ts', { pipeline: 'split', timeout: 120_000 })
  identitySnapshot = await snapshot(NORMALIZED_DIR)

  await buildFixture()
  runStatsFixture()
  runFixture()
}, 240_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true })
  if (!hasFailure) await clean(STATS_FILE, NORMALIZED_DIR, join(SAMPLE_DIR, '.mt'))
})

describe('split', () => {
  it('writes the whole book as a renumbered identity copy with chapter frontmatter', async () => {
    const chapters = await readNormalized(NORMALIZED_DIR)
    expect(chapters.map((chapter) => chapter.id)).toEqual(
      Array.from({ length: CHAPTER_COUNT }, (_, index) => index + 1),
    )
    for (const chapter of chapters) {
      const source = await readFile(join(BOOK_DIR, `chapter-${chapter.id}.en.md`), 'utf-8')
      expect(withoutFrontmatter(chapter.markdown)).toBe(source)
      const doc = readChapterDoc(chapter.markdown)
      expect(doc.number).toBe(chapter.id)
      expect(doc.meta?.language).toBe('en')
      expect(doc.chapter.title).toBe(headingOf(source))
    }
  })

  it('reruns byte-identically', async () => {
    run('01-normalization.ts', { pipeline: 'split', timeout: 120_000 })
    expect(await snapshot(NORMALIZED_DIR)).toEqual(identitySnapshot)
  })

  it('splits a middle oversized chapter and renumbers the rest of the book', async () => {
    const stats = JSON.parse(
      await readFile(join(fixtureOut, 'schema', 'stats.json'), 'utf-8'),
    ) as StatsArtifact
    expect(stats.oversize).toEqual([FIXTURE_ORIG])

    const chapters = await readNormalized(join(fixtureOut, 'normalized'))
    const total = chapters.length
    expect(chapters.map((chapter) => chapter.id)).toEqual(
      Array.from({ length: total }, (_, index) => index + 1),
    )

    const parts = chapters.filter((chapter) => chapter.heading.includes('(part '))
    const partCount = parts.length
    expect(partCount).toBeGreaterThanOrEqual(2)
    expect(parts.map((chapter) => chapter.id)).toEqual(
      Array.from({ length: partCount }, (_, index) => FIXTURE_ORIG + index),
    )
    for (const [index, part] of parts.entries()) {
      expect(part.heading).toBe(`Chapter ${part.id}: Giant (part ${index + 1}/${partCount})`)
    }
    expect(total).toBe(CHAPTER_COUNT + partCount - 1)

    // Chapters before the split keep their id; every later chapter moves down by partCount - 1.
    for (let orig = 1; orig <= CHAPTER_COUNT; orig++) {
      if (orig === FIXTURE_ORIG) continue
      const source = await readFile(join(BOOK_DIR, `chapter-${orig}.en.md`), 'utf-8')
      // The fixture replaced chapter 3 only, so an unsplit source body identifies its chapter.
      const expectedId = orig < FIXTURE_ORIG ? orig : orig + partCount - 1
      const match = chapters.find((chapter) => chapter.body === chapterBodyOf(source))
      expect(match?.id, `original chapter ${orig}`).toBe(expectedId)
      expect(chapterNumberOf(match?.markdown ?? '', 0)).toBe(expectedId)
    }

    // The fixture run must not touch the real sample artefacts.
    expect(await snapshot(NORMALIZED_DIR)).toEqual(identitySnapshot)
  })

  it('reruns a split fixture byte-identically', async () => {
    const before = await snapshot(join(fixtureOut, 'normalized'))
    runFixture()
    expect(await snapshot(join(fixtureOut, 'normalized'))).toEqual(before)
  })
})
