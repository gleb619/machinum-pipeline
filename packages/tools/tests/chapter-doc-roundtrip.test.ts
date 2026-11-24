import { describe, expect, it } from 'vitest'

import {
  type ChapterDoc,
  readChapterDoc,
  writeChapterDoc,
} from '../src/modification/chapter-doc.js'
import {
  createFullChapter,
  createSimpleChapter,
  docChapter,
  paragraphLines,
  paragraphText,
  simulateFormatterPreserve,
  simulateFormatterRewrapAt80,
} from './chapter-doc-helpers.js'

// ---------------------------------------------------------------------------
// Roundtrip
// ---------------------------------------------------------------------------

describe('write → read → write → read roundtrip', () => {
  it('preserves all fields through four stages', async () => {
    const original = createFullChapter()

    const md1 = await writeChapterDoc(original)
    const parsed1 = readChapterDoc(md1)
    const md2 = await writeChapterDoc(parsed1)
    const parsed2 = readChapterDoc(md2)

    expect(parsed2).toEqual(original)
  })

  it('roundtrips a simple chapter', async () => {
    const original = createSimpleChapter()

    const md1 = await writeChapterDoc(original)
    const parsed1 = readChapterDoc(md1)
    const md2 = await writeChapterDoc(parsed1)
    const parsed2 = readChapterDoc(md2)

    expect(parsed2).toEqual(original)
  })

  it('roundtrips with special characters in strings', async () => {
    const original: ChapterDoc = {
      number: 99,
      series: 'chapter:final.en.md',
      warnings: [{ id: 'warn:1', text: 'Text with "quotes"' }],
      chapter: docChapter('Chapter: "The End"', 'Line with: colon and "quotes".'),
    }

    const md1 = await writeChapterDoc(original)
    const parsed1 = readChapterDoc(md1)
    const md2 = await writeChapterDoc(parsed1)
    const parsed2 = readChapterDoc(md2)

    expect(parsed2).toEqual(original)
  })
})

// ---------------------------------------------------------------------------
// md-formatter compatibility
// ---------------------------------------------------------------------------

describe('md-formatter compatibility', () => {
  it('read survives wrapMode: preserve (no changes)', async () => {
    const original = createFullChapter()
    const md = await writeChapterDoc(original)
    const formatted = simulateFormatterPreserve(md)
    const parsed = readChapterDoc(formatted)

    expect(parsed.chapter.title).toBe(original.chapter.title)
    expect(parsed.number).toBe(original.number)
    expect(parsed.series).toBe(original.series)
    expect(parsed.warnings).toEqual(original.warnings)
    expect(parsed.chapter.content).toBe(original.chapter.content)
  })

  it('read survives removal of hard breaks', async () => {
    const original = createFullChapter()
    const md = await writeChapterDoc(original)
    const formatted = simulateFormatterPreserve(md).replace(/ {2}\n/g, ' ')
    const parsed = readChapterDoc(formatted)

    expect(parsed.chapter.title).toBe(original.chapter.title)
    expect(parsed.number).toBe(original.number)
    expect(parsed.series).toBe(original.series)
    expect(parsed.warnings).toEqual(original.warnings)

    expect(paragraphLines(parsed)).toHaveLength(2)
    expect(paragraphText(parsed)).toBe(
      'Sir Aldric tightened the strap of his battered leather satchel. The morning sun rose over the hills. The road from Thornhaven was long and treacherous. Bandits lurked in every shadow.',
    )
  })

  it('read survives aggressive rewrapping at 80 chars', async () => {
    const original = createFullChapter()
    const md = await writeChapterDoc(original)
    const formatted = simulateFormatterRewrapAt80(md)
    const parsed = readChapterDoc(formatted)

    expect(parsed.chapter.title).toBe(original.chapter.title)
    expect(parsed.number).toBe(original.number)
    expect(parsed.warnings).toEqual(original.warnings)

    expect(paragraphLines(parsed)).toHaveLength(2)
    expect(paragraphText(parsed)).toBe(
      'Sir Aldric tightened the strap of his battered leather satchel. The morning sun rose over the hills. The road from Thornhaven was long and treacherous. Bandits lurked in every shadow.',
    )
  })

  it('read survives formatter on chapter with many warnings', async () => {
    const original: ChapterDoc = {
      number: 7,
      series: 'chapter08.en.md, chapter09.en.md',
      warnings: [
        { id: 'gore', text: 'Graphic descriptions of wounds' },
        { id: 'spoilers', text: 'Major plot spoilers for Book 2' },
        { id: 'lang', text: 'Frequent profanity' },
      ],
      chapter: docChapter(
        'Heavily Tagged',
        [
          'First line of first paragraph.',
          'Second line of first paragraph.',
          '',
          'Only line of second paragraph.',
          '',
          'Third paragraph line one.',
          'Third paragraph line two.',
          'Third paragraph line three.',
        ].join('\n'),
      ),
    }

    const md = await writeChapterDoc(original)
    const formatted = simulateFormatterRewrapAt80(md)
    const parsed = readChapterDoc(formatted)

    expect(parsed.chapter.title).toBe(original.chapter.title)
    expect(parsed.number).toBe(original.number)
    expect(parsed.series).toBe(original.series)
    expect(parsed.warnings).toEqual(original.warnings)
    expect(paragraphLines(parsed)).toHaveLength(3)

    expect(paragraphText(parsed)).toBe(
      'First line of first paragraph. Second line of first paragraph. Only line of second paragraph. Third paragraph line one. Third paragraph line two. Third paragraph line three.',
    )
  })
})
