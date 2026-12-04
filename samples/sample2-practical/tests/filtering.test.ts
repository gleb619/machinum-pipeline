import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chapterBodyOf } from '@mt/tools'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SAMPLE_DIR, run, writeFileAt } from './helpers.js'

const BOOK_DIR = resolve(SAMPLE_DIR, '..', '..', 'books', 'book2')
const REAL_CHAPTERS = 21
const EMPTY_CHAPTER = 22
const TINY_CHAPTER = 23
const BLANK_CHAPTER = 24
const GIANT_CHAPTER = 25

let fixtureRoot = ''
let outRoot = ''

function chapterNumber(file: string): number {
  return Number(/^chapter(\d+)\.md$/.exec(file)?.[1] ?? Number.NaN)
}

function chapterFiles(files: readonly string[]): number[] {
  return files.map(chapterNumber).sort((left, right) => left - right)
}

/**
 * Synthetic book: the 21 real book2 chapters plus four dirty ones — an empty file, a one-line
 * stub, a whitespace-only file, and chapter 3's body three times over (≈3x the mean, so the
 * series filter keeps it).
 */
async function buildFixture(): Promise<void> {
  fixtureRoot = await mkdtemp(join(tmpdir(), 'mt-filter-'))
  const book = join(fixtureRoot, 'book')
  outRoot = join(fixtureRoot, 'chapters')
  // `NODE_OPTIONS=--import tsx` resolves from the run cwd, so the fixture needs `tsx`.
  await symlink(join(SAMPLE_DIR, 'node_modules'), join(fixtureRoot, 'node_modules'), 'dir')

  for (let n = 1; n <= REAL_CHAPTERS; n++) {
    const markdown = await readFile(join(BOOK_DIR, `chapter-${n}.en.md`), 'utf-8')
    await writeFileAt(join(book, `chapter-${n}.en.md`), markdown)
  }

  await writeFileAt(join(book, `chapter-${EMPTY_CHAPTER}.en.md`), '')
  await writeFileAt(
    join(book, `chapter-${TINY_CHAPTER}.en.md`),
    `# Chapter ${TINY_CHAPTER}: Stub\n\nNope.\n`,
  )
  await writeFileAt(join(book, `chapter-${BLANK_CHAPTER}.en.md`), '   \n\n')

  const third = await readFile(join(BOOK_DIR, 'chapter-3.en.md'), 'utf-8')
  const tripled = [chapterBodyOf(third), chapterBodyOf(third), chapterBodyOf(third)].join('\n\n')
  await writeFileAt(
    join(book, `chapter-${GIANT_CHAPTER}.en.md`),
    `# Chapter ${GIANT_CHAPTER}: Giant\n\n${tripled}\n`,
  )

  await writeFileAt(
    join(fixtureRoot, 'mt.json'),
    `${JSON.stringify(
      {
        project: { name: 'mt-filter-fixture' },
        uris: {
          book2: `chapter://${book}`,
          chapters: `md://${outRoot}`,
          schema: `md://${join(outRoot, 'schema')}`,
        },
      },
      null,
      2,
    )}\n`,
  )
}

function runFilter(stage: 'cleanup' | 'seriesFilter'): void {
  run(join(SAMPLE_DIR, 'pipelines', '01-normalization.ts'), {
    pipeline: stage,
    cwd: fixtureRoot,
    timeout: 120_000,
  })
}

beforeAll(async () => {
  await buildFixture()
  runFilter('cleanup')
  runFilter('seriesFilter')
}, 240_000)

afterAll(async () => {
  if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true })
})

describe('filtering', () => {
  it('drops empty, blank and trivial chapters and keeps every real one', async () => {
    const files = await readdir(join(outRoot, 'filtered', 'cleanup'))
    expect(chapterFiles(files)).toEqual([
      ...Array.from({ length: REAL_CHAPTERS }, (_, index) => index + 1),
      GIANT_CHAPTER,
    ])
    expect(files).not.toContain(`chapter${EMPTY_CHAPTER}.md`)
    expect(files).not.toContain(`chapter${TINY_CHAPTER}.md`)
    expect(files).not.toContain(`chapter${BLANK_CHAPTER}.md`)
  })

  it('keeps only the oversized chapter for the series hand-off', async () => {
    const files = await readdir(join(outRoot, 'filtered', 'series'))
    expect(chapterFiles(files)).toEqual([GIANT_CHAPTER])
  })

  it('is deterministic across a rerun', async () => {
    const file = join(outRoot, 'filtered', 'series', `chapter${GIANT_CHAPTER}.md`)
    const before = await readFile(file, 'utf-8')
    runFilter('seriesFilter')
    expect(await readFile(file, 'utf-8')).toBe(before)
  })
})
