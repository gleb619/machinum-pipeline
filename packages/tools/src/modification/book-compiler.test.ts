import { Chapter, createExchange, getVariable, itemOf } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import {
  BookWordCountError,
  VAR_BOOK,
  assertBookWordCount,
  bookCompiler,
  bookCompilerBuild,
  bookCompilerEmit,
  bookCompilerValidate,
  checkBookWordCount,
} from './book-compiler.js'
import type { BookDoc } from './book-compiler.js'
import type { ChapterDoc } from './chapter-doc.js'

const ctx = {} as ToolContext

function makeChapter(number: number, title: string, bodyText = 'Some paragraph.'): ChapterDoc {
  return {
    number,
    warnings: [],
    chapter: new Chapter({
      id: `chapter-${number}`,
      meta: { bookId: 'book', index: number },
      text: `# ${title}\n\n${bodyText}`,
    }),
  }
}

function headings(markdown: string): string[] {
  return markdown.split('\n').filter((line) => line.startsWith('# '))
}

describe('book-compiler', () => {
  it('builds a TOC from 3 chapters with matching anchors', async () => {
    const chapters = [
      makeChapter(1, 'Chapter One', 'First paragraph.'),
      makeChapter(2, 'Chapter Two', 'Second paragraph.'),
      makeChapter(3, 'Chapter Three', 'Third paragraph.'),
    ]

    const result = await bookCompiler.invoke(createExchange({ title: 'Test Book', chapters }), ctx)

    const markdown = itemOf(result)
    expect(markdown).toContain('title: "Test Book"')
    expect(markdown).toContain('chapterCount: 3')
    expect(markdown).toContain('## Table of Contents')
    expect(markdown).toContain('- [Chapter One](#chapter-one)')
    expect(markdown).toContain('- [Chapter Two](#chapter-two)')
    expect(markdown).toContain('- [Chapter Three](#chapter-three)')
    expect(headings(markdown)).toEqual(['# Chapter One', '# Chapter Two', '# Chapter Three'])
    expect(markdown.endsWith('\n')).toBe(true)
  })

  it('accepts a bare list of chapters', async () => {
    const chapters = [
      makeChapter(1, 'Chapter One', 'First paragraph.'),
      makeChapter(2, 'Chapter Two', 'Second paragraph.'),
    ]

    const result = await bookCompiler.invoke(createExchange(chapters), ctx)

    expect(headings(itemOf(result))).toEqual(['# Chapter One', '# Chapter Two'])
  })

  it('reports gaps, duplicate numbers, out-of-order chapters, duplicate titles and duplicate paragraphs', async () => {
    const chapters = [
      makeChapter(1, 'Alpha', 'Shared paragraph.'),
      makeChapter(2, 'Beta', 'Unique beta text.'),
      makeChapter(2, 'Beta', 'Unique beta text.'),
      makeChapter(5, 'Delta', 'Shared paragraph.'),
      makeChapter(3, 'Gamma', 'Unique gamma text.'),
    ]

    const result = await bookCompiler.invoke(createExchange({ title: 'T', chapters }), ctx)
    const doc = getVariable<BookDoc>(result, VAR_BOOK)

    const codes = doc?.warnings.map((warning) => warning.code) ?? []
    expect(codes).toContain('DUPLICATE_NUMBER')
    expect(codes).toContain('GAP')
    expect(codes).toContain('OUT_OF_ORDER')
    expect(codes).toContain('DUPLICATE_TITLE')
    expect(codes).toContain('DUPLICATE_PARAGRAPH')

    const gap = doc?.warnings.find((warning) => warning.code === 'GAP')
    expect(gap?.chapterNumber).toBe(4)
    const duplicate = doc?.warnings.find((warning) => warning.code === 'DUPLICATE_NUMBER')
    expect(duplicate?.chapterNumber).toBe(2)
  })

  it('reports an empty chapter body', async () => {
    const chapters = [
      makeChapter(1, 'Alpha', 'Text.'),
      {
        ...makeChapter(2, 'Beta'),
        chapter: new Chapter({
          id: 'chapter-2',
          meta: { bookId: 'book', index: 2 },
          text: '# Beta',
        }),
      },
    ]

    const built = await bookCompilerBuild.invoke(createExchange({ chapters }), ctx)
    const validated = await bookCompilerValidate.invoke(built, ctx)

    const codes = itemOf(validated).warnings.map((warning) => warning.code)
    expect(codes).toContain('EMPTY_BODY')
    const empty = itemOf(validated).warnings.find((warning) => warning.code === 'EMPTY_BODY')
    expect(empty?.chapterNumber).toBe(2)
  })

  it('uses a domain chapter index as its chapter number', async () => {
    const chapters = [
      new Chapter({ id: 'c2', meta: { bookId: 'b', index: 2 }, text: '# Prologue\n\nText.' }),
      new Chapter({ id: 'c3', meta: { bookId: 'b', index: 3 }, text: '# Epilogue\n\nMore text.' }),
    ]

    const built = await bookCompilerBuild.invoke(createExchange(chapters), ctx)

    expect(itemOf(built).chapters.map((chapter) => chapter.number)).toEqual([2, 3])
  })

  it('emits markdown only — the target does the writing', async () => {
    const doc: BookDoc = {
      title: 'My Book',
      chapters: [makeChapter(1, 'Chapter One', 'First paragraph.')],
      toc: [{ number: 1, title: 'Chapter One', anchor: 'chapter-one' }],
      warnings: [],
    }

    const result = await bookCompilerEmit.invoke(createExchange(doc), ctx)

    expect(itemOf(result)).toContain('# Chapter One')
    expect(itemOf(result)).toContain('---')
    expect(itemOf(result)).toContain('## Table of Contents')
    expect(itemOf(result).endsWith('\n')).toBe(true)
  })

  it('writes a wordCount that a fresh recount of the chapters confirms', async () => {
    const chapters = [
      makeChapter(1, 'Chapter One', 'First paragraph here.'),
      makeChapter(2, 'Chapter Two', 'Second paragraph with four words.'),
    ]

    const result = await bookCompiler.invoke(createExchange({ title: 'T', chapters }), ctx)
    const markdown = itemOf(result)

    expect(markdown).toContain('wordCount: 8')
    expect(checkBookWordCount(markdown)).toEqual({ declared: 8, actual: 8 })
  })

  it('fails loudly when the frontmatter wordCount drifts from the chapters', async () => {
    const chapters = [makeChapter(1, 'Chapter One', 'First paragraph here.')]
    const result = await bookCompiler.invoke(createExchange({ title: 'T', chapters }), ctx)
    const tampered = itemOf(result).replace(/^wordCount: \d+$/m, 'wordCount: 1')

    expect(() => assertBookWordCount(tampered)).toThrow(BookWordCountError)
    expect(() => assertBookWordCount(tampered)).toThrow(
      'book.md wordCount 1 does not match the assembled chapters (3)',
    )
  })

  it('reports a missing frontmatter wordCount as drift', async () => {
    const markdown = '---\ntitle: "T"\n---\n\n## Table of Contents\n\n---\n\n# One\n\nTwo words.\n'

    expect(() => assertBookWordCount(markdown)).toThrow(BookWordCountError)
    expect(() => assertBookWordCount(markdown)).toThrow(
      'book.md declares no wordCount; its chapters hold 2 words',
    )
  })
})
