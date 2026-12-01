import { readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type Glossary,
  type PreprocessReport,
  type QualityArtifact,
  digitMultiset,
  inferRuGrammar,
} from '@mt/tools'
import { afterAll, describe, expect, it } from 'vitest'
import { type DirtyChapter, buildDirtyBook } from './dirty-book.js'
import { run } from './helpers.js'

/**
 * The preprocess branch driven by its gate, not by a flag (T239).
 *
 * `preprocess.test.ts` proves the branch with `MT_FORCE_BRANCH` over a clean book and with
 * scripted single-chapter replies. Neither proves the branch ever runs on its own: here the
 * dirty fixture book makes `quality.json` say `preprocess`, `filter://gate/preprocess` passes
 * the stream because of that verdict (`forced=false`), and only the chapters that actually
 * failed are sent to the model. The sample mock repairs the seeded spelling defects and applies
 * each chapter's gender pins, so the cleaning is visible in `chapters/prepared/` rather than only
 * in a report row. `@normalized` itself must stay untouched (copy-on-write).
 */

/** Chapter the fixture glossary flips `Renn` in: before it the pin is male, from it female. */
const FLIP_CHAPTER = 8

/**
 * Two chapters carrying the same character with the opposite wrong pronoun, each also leaking a
 * metadata line so the CPU gate fails it. Together they prove `genderTimeline` is projected at
 * the chapter number inside a real run, not only in a unit call.
 */
const GENDER_CHAPTERS: readonly DirtyChapter[] = [
  {
    name: 'gender before the flip',
    reason: 'leaks',
    text: [
      '# Chapter 7: The Papers',
      '',
      'Renn told the harbourmaster she would bring the boat in before the storm, and she did not.',
      'Vera wrote the name in the ledger anyway, because Vera never argued with the tide.',
      '',
      'Source: http://example.com/renn-papers',
      '',
    ].join('\n'),
  },
  {
    name: 'gender after the flip',
    reason: 'leaks',
    text: [
      '# Chapter 8: The Return',
      '',
      'Renn came back in spring and he never explained the papers, and he left again by dusk.',
      'Vera said he would sign the accession book before the audit.',
      '',
      "Translator's note: the ledger numbering differs from the print edition.",
      '',
    ].join('\n'),
  },
]

/** `chapters/glossary.json` of the fixture: one flipped character, one stable one. */
function fixtureGlossary(): Glossary {
  return {
    terms: [
      {
        id: 'renn',
        term: 'Renn',
        type: 'character',
        count: 4,
        firstChapter: 7,
        ru: 'Ренн',
        aliases: ['Tobias Renn'],
        ruGrammar: inferRuGrammar('Ренн'),
        genderTimeline: [
          {
            chapter: FLIP_CHAPTER,
            value: 'f',
            evidence: { chapter: FLIP_CHAPTER, quote: 'Renn came back in spring' },
          },
        ],
      },
      {
        id: 'vera',
        term: 'Vera',
        type: 'character',
        count: 6,
        firstChapter: 7,
        ru: 'Вера',
        aliases: ['Vera Lindqvist'],
        ruGrammar: inferRuGrammar('Вера'),
      },
    ],
    ignored: [],
    rejected: [],
  }
}

/** Unforces the branch: an empty value also defeats a stray `MT_FORCE_BRANCH` in the shell. */
const UNFORCED_ENV = { MT_FORCE_BRANCH: '' }

const roots: string[] = []

afterAll(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('preprocess branch on a dirty fixture book', () => {
  it('runs from the gate verdict alone, cleans only the failed chapters and feeds the fixator', async () => {
    const book = await buildDirtyBook(GENDER_CHAPTERS, fixtureGlossary())
    roots.push(book.root)
    const chapterCount = book.texts.length

    run('03-preparation.ts', {
      pipeline: 'quality',
      cwd: book.root,
      env: UNFORCED_ENV,
      timeout: 120_000,
    })
    const quality = JSON.parse(await readFile(book.qualityFile, 'utf-8')) as QualityArtifact
    const normalized = await Promise.all(
      book.texts.map((_, index) =>
        readFile(join(book.normalizedDir, `chapter${index + 1}.md`), 'utf-8'),
      ),
    )
    expect(quality.verdict).toBe('preprocess')
    expect(quality.source).toBe(`chapter://${book.normalizedDir}`)
    expect(quality.summary.hard).toEqual([2, 6, 7, 8])
    const failing = quality.chapters.filter((chapter) => !chapter.pass).map((chapter) => chapter.n)
    expect(failing).toEqual([1, 2, 4, 5, 6, 7, 8])

    // `@prepared` is seeded from the canonical book first; preprocess then repairs it in place.
    run('03-preparation.ts', {
      pipeline: 'seedPrepared',
      cwd: book.root,
      env: UNFORCED_ENV,
      timeout: 120_000,
    })
    const output = run('03-preparation.ts', {
      pipeline: 'preprocess',
      cwd: book.root,
      env: UNFORCED_ENV,
      timeout: 120_000,
    })
    const gateLines = output
      .split('\n')
      .filter((line) =>
        line.includes('gate active=preprocess verdict=preprocess forced=false skip=false'),
      )
    expect(gateLines).toHaveLength(1)

    const report = JSON.parse(await readFile(book.reportFile, 'utf-8')) as PreprocessReport
    expect(report.version).toBe(1)
    expect(report.verdict).toBe('preprocess')
    expect(report.forced).toBe(false)
    expect(report.chapters.map((chapter) => chapter.n)).toEqual(
      Array.from({ length: chapterCount }, (_, index) => index + 1),
    )
    const rowOf = (n: number) => {
      const row = report.chapters.find((chapter) => chapter.n === n)
      if (!row) throw new Error(`no preprocess row for chapter ${n}`)
      return row
    }

    // Exactly the chapters the gate failed reach the model, one request each.
    const called = report.chapters
      .filter((chapter) => chapter.calls > 0)
      .map((chapter) => chapter.n)
    expect(called).toEqual(failing)
    expect(report.chapters.every((chapter) => chapter.calls === 0 || chapter.calls === 1)).toBe(
      true,
    )
    for (const n of failing) {
      expect(rowOf(n).llmFixed, `chapter ${n} applied its reply`).toBe(true)
      expect(rowOf(n).digitsEqual, `chapter ${n} kept its digits`).toBe(true)
    }
    // The one passing chapter is copied, not called.
    expect(rowOf(3)).toMatchObject({ llmFixed: false, linesChanged: 0, calls: 0 })

    // chapters/prepared/ carries every chapter, defects repaired, line count and digits kept.
    const files = (await readdir(book.preparedDir)).filter((file) => file.endsWith('.md')).sort()
    expect(files).toHaveLength(chapterCount)
    for (let n = 1; n <= chapterCount; n++) {
      const source = normalized[n - 1] ?? ''
      const cleaned = await readFile(join(book.preparedDir, `chapter${n}.md`), 'utf-8')
      expect(cleaned.split('\n').length, `chapter ${n} line count`).toBe(source.split('\n').length)
      expect(digitMultiset(cleaned), `chapter ${n} digits`).toBe(digitMultiset(source))
    }
    expect(await readFile(join(book.preparedDir, 'chapter3.md'), 'utf-8')).toBe(normalized[2])

    const first = await readFile(join(book.preparedDir, 'chapter1.md'), 'utf-8')
    expect(first).not.toContain('recieved')
    expect(first).toContain('received')
    expect(rowOf(1).linesChanged).toBeGreaterThanOrEqual(1)

    // The same name, normalised in opposite directions by the chapter it appears in.
    const before = await readFile(join(book.preparedDir, 'chapter7.md'), 'utf-8')
    expect(before).toContain('Renn told the harbourmaster he would bring')
    expect(before).not.toContain('she')
    const after = await readFile(join(book.preparedDir, 'chapter8.md'), 'utf-8')
    expect(after).toContain('Renn came back in spring and she never explained')
    expect(after).toContain('Vera said she would sign')
    expect(rowOf(7).linesChanged).toBeGreaterThanOrEqual(1)
    expect(rowOf(8).linesChanged).toBeGreaterThanOrEqual(1)

    // Copy-on-write: the canonical book keeps its defects, only `@prepared` was repaired.
    const untouched = await readFile(join(book.normalizedDir, 'chapter1.md'), 'utf-8')
    expect(untouched).toContain('recieved')

    // The single fixate pass consumes the repaired chapters in place: the book still carries
    // the defects, `chapters/prepared/` must not.
    run('03-preparation.ts', {
      pipeline: 'fixate',
      cwd: book.root,
      env: UNFORCED_ENV,
      timeout: 120_000,
    })
    const prepared = (await readdir(book.preparedDir)).sort()
    expect(prepared).toHaveLength(chapterCount)
    // Every seeded chapter survived: chapter 3 (gate verdict pass) is still there.
    expect(prepared).toContain('chapter3.md')
    const preparedFirst = await readFile(join(book.preparedDir, 'chapter1.md'), 'utf-8')
    expect(preparedFirst).toContain('received')
    expect(preparedFirst).not.toContain('recieved')
    const preparedLast = await readFile(
      join(book.preparedDir, `chapter${FLIP_CHAPTER}.md`),
      'utf-8',
    )
    expect(preparedLast).toContain('Renn came back in spring and she never explained')
  }, 240_000)
})
