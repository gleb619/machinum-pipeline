import { mkdtemp, readFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type ChapterMeasure,
  type ChapterQualityRow,
  type Glossary,
  type QualityReason,
  analyzeChapter,
  bodyCharsOf,
  buildQualitySignals,
  buildStats,
  chapterBodyOf,
  serializeGlossary,
  serializeQualitySignals,
} from '@mt/tools'
import { CHAPTERS, SAMPLE_DIR, writeFileAt } from './helpers.js'

/**
 * The dirty fixture book of the preparation phase (T238 matrix, shared with T239).
 *
 * A temp project that owns its own `mt.json`, so `@book2`/`@chapters` point at the fixture and
 * the sample checkout stays untouched. The book is real prose from `books/book2` with defects
 * injected, plus one synthetic chapter per defect class: chapter 1 typos + an unbalanced quote,
 * chapter 2 a zero-width char + `<b>` markup + a `Source:` URL leak, chapter 3 clean, then
 * `BAD_FIXTURES` (mojibake, foreign script, duplicate paragraph) and any caller extras.
 *
 * Built and removed by the test that asks for it; never committed.
 */

/** The real book the fixture copies its prose from. */
export const BOOK2_DIR = join(SAMPLE_DIR, '..', '..', 'books', 'book2')

/** One seeded defect chapter of the fixture, with the signal it must trip on its own. */
export interface DirtyChapter {
  readonly name: string
  readonly reason: QualityReason
  readonly text: string
}

export const TYPO_LINE = 'He recieved the definately seperate adress and occured wich untill.'

export const DUPLICATE_PARAGRAPH =
  'Anna walked through the harbour at dawn. The boats were already out. She counted seven sails and turned for home.'

/**
 * One chapter per defect class, appended after the three real chapters. Each case must fail on
 * its own named signal so a regression in one detector cannot hide behind another.
 */
export const BAD_FIXTURES: readonly DirtyChapter[] = [
  {
    name: 'mojibake',
    reason: 'typos',
    text: [
      '# Chapter 4: Mojibake',
      '',
      'Itâ€™s a story about AndrÃ© and the cafÃ©. He said â€œhelloâ€ and left.',
      'The â€œsunâ€ rose over the harbour. AndrÃ© waved at the boats.',
      '',
    ].join('\n'),
  },
  {
    name: 'foreign script',
    reason: 'foreign',
    text: [
      '# Chapter 5: Foreign script',
      '',
      'Привет мир. Это русский текст, который не должен быть здесь.',
      'Анна шла по набережной и смотрела на воду. The harbour was quiet.',
      '',
    ].join('\n'),
  },
  {
    name: 'duplicate paragraph',
    reason: 'structure',
    text: [
      '# Chapter 6: Duplicate paragraph',
      '',
      DUPLICATE_PARAGRAPH,
      '',
      DUPLICATE_PARAGRAPH,
      '',
      DUPLICATE_PARAGRAPH,
      '',
    ].join('\n'),
  },
]

/** One built fixture project: paths plus the chapter text in file order (index = n - 1). */
export interface DirtyBook {
  /** Temp project root — the `mt run` cwd. */
  readonly root: string
  readonly book: string
  readonly out: string
  readonly qualityFile: string
  readonly reportFile: string
  /** The fixture's `@normalized` book: flat `chapter<N>.md`, exactly as phase 01 writes it. */
  readonly normalizedDir: string
  readonly preparedDir: string
  readonly texts: readonly string[]
}

function measure(n: number, markdown: string): ChapterMeasure {
  return {
    n,
    id: String(n),
    words: markdown.split(/\s+/).filter(Boolean).length,
    bodyChars: bodyCharsOf(markdown),
    tokens: 0,
  }
}

/**
 * Writes the fixture project and returns its paths. `extra` chapters are appended after the
 * matrix (so chapter numbers stay deterministic); `glossary` lands at `chapters/glossary.json`,
 * the gender source of the preprocess prompt. The same texts are written twice: as the authored
 * `book2` corpus and as `chapters/normalized/chapter<N>.md`, the flat layout phase 01 produces
 * and every preparation stage reads.
 *
 * `mt.json` mirrors the sample's gate settings against the temp paths, so the preprocess branch
 * resolves its artifact from the config chain exactly as a real run does.
 */
export async function buildDirtyBook(
  extra: readonly DirtyChapter[] = [],
  glossary?: Glossary,
): Promise<DirtyBook> {
  const root = await mkdtemp(join(tmpdir(), 'mt-dirty-book-'))
  const book = join(root, 'book')
  const out = join(root, 'chapters')
  const schema = join(out, 'schema')
  const normalized = join(out, 'normalized')
  // `NODE_OPTIONS=--import tsx` resolves from the run cwd, so the fixture needs `tsx`.
  await symlink(join(SAMPLE_DIR, 'node_modules'), join(root, 'node_modules'), 'dir')
  await writeFileAt(
    join(root, 'mt.json'),
    `${JSON.stringify(
      {
        project: { name: 'mt-dirty-book-fixture' },
        uris: {
          book2: `chapter://${book}`,
          chapters: `md://${out}`,
          schema: `md://${schema}`,
          normalized: `chapter://${normalized}`,
          prepared: `chapter://${join(out, 'prepared')}`,
          'prepared-out': `chapter://${join(out, 'prepared')}?prune=true`,
        },
        settings: {
          'llm.tool': 'mock',
          'gates.preprocess.artifact': `md://${join(schema, 'quality.json')}`,
          'gates.preprocess.forceEnv': 'MT_FORCE_BRANCH',
          'gates.preprocess.forceValue': 'preprocess',
        },
      },
      null,
      2,
    )}\n`,
  )

  const first = await readFile(join(BOOK2_DIR, 'chapter-1.en.md'), 'utf-8')
  const second = await readFile(join(BOOK2_DIR, 'chapter-2.en.md'), 'utf-8')
  const third = await readFile(join(BOOK2_DIR, 'chapter-3.en.md'), 'utf-8')

  const dirtyFirst = `${first.trimEnd()}\n\n${TYPO_LINE}\n\n“Nobody saw anything.\n`
  const dirtySecond = `${second.replace(' the ', ' the\u200b ').trimEnd()}\n\n<b>bold</b>\nSource: http://example.com/x\n`

  const texts = [
    dirtyFirst,
    dirtySecond,
    third,
    ...BAD_FIXTURES.map((fixture) => fixture.text),
    ...extra.map((chapter) => chapter.text),
  ]
  const mean = buildStats(texts.map((text, index) => measure(index + 1, text))).book.mean
  const rows: ChapterQualityRow[] = []
  for (const [index, text] of texts.entries()) {
    await writeFileAt(join(book, `chapter${index + 1}.en.md`), text)
    // Phase 01's output layout: flat, plain `chapter<N>.md` chapters plus the CPU quality rows
    // in the `schema/quality-signals.json` sidecar that phase 03 reads.
    await writeFileAt(join(normalized, `chapter${index + 1}.md`), text)
    const signals = await analyzeChapter(text)
    const bodyChars = bodyCharsOf(text)
    rows.push({
      n: index + 1,
      words: chapterBodyOf(text).split(/\s+/).filter(Boolean).length,
      bodyChars,
      ratioToMean: mean > 0 ? Math.round((bodyChars / mean) * 10_000) / 10_000 : 0,
      per1kTypos: signals.per1kTypos,
      forbidden: signals.forbidden,
      structure: signals.structure,
      leaks: signals.leaks,
      foreignPct: signals.foreignPct,
      quotePct: signals.quotePct,
      tokPerWord: signals.tokPerWord,
    })
  }
  await writeFileAt(
    join(schema, 'quality-signals.json'),
    serializeQualitySignals(buildQualitySignals(rows, `chapter://${normalized}`)),
  )
  // The gate reads its proper-noun corpus from `@chapters`; the real book's names are editorial
  // input, so the fixture carries them along or every name would count as a typo.
  await writeFileAt(join(out, 'names.json'), await readFile(join(CHAPTERS, 'names.json'), 'utf-8'))
  if (glossary) await writeFileAt(join(out, 'glossary.json'), serializeGlossary(glossary))

  return {
    root,
    book,
    out,
    qualityFile: join(schema, 'quality.json'),
    reportFile: join(schema, 'preprocess-report.json'),
    normalizedDir: normalized,
    preparedDir: join(out, 'prepared'),
    texts,
  }
}
