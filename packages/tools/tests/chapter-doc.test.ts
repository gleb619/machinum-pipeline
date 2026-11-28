import { Chapter, chapterTree } from '@mt/core'
import { describe, expect, it } from 'vitest'

import {
  type ChapterBodyInput,
  type ChapterDoc,
  readChapterDoc,
  termsOfBody,
  toChapterBody,
  writeChapterDoc,
} from '../src/modification/chapter-doc.js'
import {
  createFullChapter,
  createSimpleChapter,
  docChapter,
  paragraphLines,
} from './chapter-doc-helpers.js'

// ---------------------------------------------------------------------------
// writeChapterDoc (async — uses remark)
// ---------------------------------------------------------------------------

describe('writeChapterDoc', () => {
  it('produces correct markdown with all frontmatter fields', async () => {
    const doc = createFullChapter()
    const md = await writeChapterDoc(doc)

    expect(md).toContain('---')
    expect(md).toContain('number: 1')
    expect(md).toContain('series: chapter09.en.md, chapter10.en.md')
    expect(md).toContain('warnings:')
    expect(md).toContain('  - id: 1')
    expect(md).toContain('    text: Type on line 2, with `HUIJKL` text')
    expect(md).toContain('  - id: lang')
    expect(md).toContain('    text: Strong language')
    expect(md).toContain('# Chapter 1: The Road from Thornhaven')
  })

  it('omits series when undefined', async () => {
    const doc = createSimpleChapter()
    const md = await writeChapterDoc(doc)

    expect(md).not.toContain('series:')
    expect(md).toContain('number: 2')
    expect(md).toContain('# Simple Chapter')
  })

  it('omits warnings array when empty', async () => {
    const doc = createSimpleChapter()
    const md = await writeChapterDoc(doc)

    expect(md).not.toContain('warnings:')
  })

  it('escapes strings that need quoting in YAML', async () => {
    const doc: ChapterDoc = {
      number: 3,
      series: 'chapter:one.en.md, chapter:two.en.md',
      warnings: [{ id: 'warn:1', text: 'Has "quotes" and: colons' }],
      chapter: docChapter('Quoted', 'Body text.'),
    }
    const md = await writeChapterDoc(doc)

    expect(md).toContain('series: "chapter:one.en.md, chapter:two.en.md"')
    expect(md).toContain('id: "warn:1"')
    expect(md).toContain('text: "Has \\"quotes\\" and: colons"')
  })
})

// ---------------------------------------------------------------------------
// readChapterDoc (sync)
// ---------------------------------------------------------------------------

describe('readChapterDoc', () => {
  it('correctly parses a full markdown document', async () => {
    const doc = createFullChapter()
    const md = await writeChapterDoc(doc)
    const parsed = readChapterDoc(md)

    expect(parsed.chapter.title).toBe(doc.chapter.title)
    expect(parsed.number).toBe(doc.number)
    expect(parsed.series).toBe(doc.series)
    expect(parsed.warnings).toEqual(doc.warnings)
    expect(parsed.chapter.content).toBe(doc.chapter.content)
  })

  it('correctly parses markdown without optional fields', () => {
    const md = '# Simple Title\n\nFirst paragraph.\n\nSecond paragraph.'
    const parsed = readChapterDoc(md)

    expect(parsed.chapter.title).toBe('Simple Title')
    expect(parsed.number).toBeUndefined()
    expect(parsed.series).toBeUndefined()
    expect(parsed.warnings).toEqual([])
    expect(parsed.chapter.content).toBe('First paragraph.\n\nSecond paragraph.')
  })

  it('reads warnings from frontmatter', () => {
    const md = '---\nnumber: 5\nwarnings:\n  - id: x\n    text: y\n---\n\n# Title\n\nBody.'
    const parsed = readChapterDoc(md)

    expect(parsed.number).toBe(5)
    expect(parsed.warnings).toEqual([{ id: 'x', text: 'y' }])
  })

  it('preserves lines within paragraphs when hard breaks present', () => {
    const md = '# Poetry\n\nRoses are red  \nViolets are blue\n\nSugar is sweet  \nAnd so are you'
    const parsed = readChapterDoc(md)

    expect(paragraphLines(parsed)).toEqual([
      ['Roses are red', 'Violets are blue'],
      ['Sugar is sweet', 'And so are you'],
    ])
  })

  it('handles paragraphs without hard breaks', () => {
    const md =
      '# Title\n\nThis is one long paragraph that spans multiple words without any hard line breaks.\n\nSecond paragraph here.'
    const parsed = readChapterDoc(md)

    expect(paragraphLines(parsed)).toHaveLength(2)
    expect(paragraphLines(parsed)[0]).toEqual([
      'This is one long paragraph that spans multiple words without any hard line breaks.',
    ])
    expect(paragraphLines(parsed)[1]).toEqual(['Second paragraph here.'])
  })

  it('keeps a frontmatter number of 0', () => {
    const md = '---\nnumber: 0\n---\n\n# Prologue\n\nBody.'
    expect(readChapterDoc(md).number).toBe(0)
  })

  it('returns undefined for a missing or non-numeric frontmatter number', () => {
    expect(readChapterDoc('# Title\n\nBody.').number).toBeUndefined()
    expect(readChapterDoc('---\nnumber: abc\n---\n\n# Title\n\nBody.').number).toBeUndefined()
  })

  it('throws on missing h1', () => {
    expect(() => readChapterDoc('no heading here')).toThrow('no h1 title found')
    expect(() => readChapterDoc('')).toThrow('no h1 title found')
  })
})

// ---------------------------------------------------------------------------
// Body inputs
// ---------------------------------------------------------------------------

describe('toChapterBody', () => {
  it('normalizes string, Chapter, node, and ChapterBody inputs', () => {
    const chapter = docChapter('T', 'Body text.')
    const node = readChapterDoc('# Title\n\nBody text.')

    expect(toChapterBody('# Title\n\nMarkdown body.')).toBe('Markdown body.')
    expect(toChapterBody('Plain body.')).toBe('Plain body.')
    expect(toChapterBody(chapter)).toBe('Body text.')
    expect(toChapterBody(node.chapter)).toBe('Body text.')
    expect(toChapterBody(node.chapterTree())).toBe('Body text.')
  })
})

// ---------------------------------------------------------------------------
// Reported terms
// ---------------------------------------------------------------------------

describe('termsOfBody', () => {
  const report = [{ term: 'Vael', ru: 'Ваэль', type: 'character' as const }]

  it('reads the report off every body input', () => {
    const chapter = new Chapter({
      id: 'c',
      meta: { bookId: 'b' },
      text: '# T\n\nBody text.',
      terms: report,
    })

    expect(termsOfBody(chapter)).toEqual(report)
    expect(termsOfBody(chapter.body())).toEqual(report)
    expect(termsOfBody(chapterTree(chapter))).toEqual(report)
    expect(termsOfBody('# Title\n\nMarkdown body.')).toEqual([])
    expect(termsOfBody(null)).toEqual([])
    expect(termsOfBody(undefined)).toEqual([])
  })

  it('normalizes what a hand-built view reports instead of trusting it', () => {
    // Not a real ChapterBody: exactly the untrusted shape a legacy pipeline may hand over.
    const view = (terms: unknown): ChapterBodyInput => ({ terms }) as unknown as ChapterBodyInput

    expect(termsOfBody(view([{ term: 'Vael', ru: '', type: 'monster' }]))).toEqual([])
    expect(termsOfBody(view([{ term: ' Vael ', ru: 'Ваэль', type: 'character' }]))).toEqual(report)
    expect(termsOfBody(view(() => [{ term: 'Grog', ru: 'Грог' }]))).toEqual([
      { term: 'Grog', ru: 'Грог', type: null },
    ])
  })
})
