import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  readBookContent,
  readChapterContent,
  readProjectText,
  resolveProjectPath,
} from '../src/project-content.js'

const BOOK_MD = [
  '---',
  'title: "The Quiet Signal"',
  'chapterCount: 3',
  'wordCount: 42',
  '---',
  '',
  '## Table of Contents',
  '',
  '- [Chapter 1: Arrival](#chapter-1-arrival)',
  '',
  '---',
  '',
  '# Chapter 1: Arrival',
  '',
  'The rain came off the bay all morning.',
  '',
  '---',
  '',
  '# Chapter 2: Hiss',
  '',
  'Hiss, not silence.',
  '',
].join('\n')

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mt-content-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** Write a project book the way `book://` does (`<dir>/book.md`). */
async function writeBook(dir: string, markdown = BOOK_MD): Promise<string> {
  await mkdir(join(root, dir), { recursive: true })
  await writeFile(join(root, dir, 'book.md'), markdown)
  return dir
}

/** Write a chapter corpus under `<dir>/chapters`. */
async function writeChapters(dir: string, chapters: Record<string, string>): Promise<string> {
  await mkdir(join(root, dir, 'chapters'), { recursive: true })
  for (const [name, text] of Object.entries(chapters)) {
    await writeFile(join(root, dir, 'chapters', name), text)
  }
  return dir
}

describe('resolveProjectPath', () => {
  it('resolves a path inside the project root', () => {
    expect(resolveProjectPath(root, 'books/book2')).toBe(join(root, 'books', 'book2'))
  })

  it('rejects absolute paths and traversal', () => {
    expect(() => resolveProjectPath(root, '/etc/passwd')).toThrow(/Absolute paths/)
    expect(() => resolveProjectPath(root, '../outside')).toThrow(/Path traversal/)
    expect(() => resolveProjectPath(root, '')).toThrow(/non-empty/)
  })
})

describe('readBookContent', () => {
  it('returns frontmatter, title and the chapter index without content', async () => {
    const dir = await writeBook('book', BOOK_MD)
    await writeChapters(dir, {
      'chapter-1.en.md': '# Chapter 1: Arrival\n\nbody',
      'chapter-2.en.md': '# Chapter 2: Hiss\n\nbody',
    })

    const book = await readBookContent(root, dir)

    expect(book.path).toBe('book')
    expect(book.title).toBe('The Quiet Signal')
    expect(book.frontmatter).toMatchObject({ title: 'The Quiet Signal', chapterCount: 3 })
    expect(book.chapters).toEqual([
      { num: 1, title: 'Chapter 1: Arrival', file: 'book/chapters/chapter-1.en.md', lang: 'en' },
      { num: 2, title: 'Chapter 2: Hiss', file: 'book/chapters/chapter-2.en.md', lang: 'en' },
    ])
    expect(book.content).toBeUndefined()
  })

  it('includes the assembled markdown when requested', async () => {
    const dir = await writeBook('book')
    const book = await readBookContent(root, dir, { content: true })
    expect(book.content).toContain('# Chapter 1: Arrival')
  })

  it('accepts the book.md path itself', async () => {
    const dir = await writeBook('book')
    const book = await readBookContent(root, join(dir, 'book.md'))
    expect(book.path).toBe('book')
    expect(book.title).toBe('The Quiet Signal')
  })

  it('finds the artifact one level deeper (<dir>/book/book.md)', async () => {
    const dir = await writeBook('books/book2/book')
    const book = await readBookContent(root, dir)
    expect(book.path).toBe(join('books', 'book2', 'book'))
  })

  it('names the looked-for paths when the book is missing', async () => {
    await expect(readBookContent(root, 'missing')).rejects.toThrow(/Book not found: missing/)
  })

  it('indexes a chapter corpus that was never assembled', async () => {
    await mkdir(join(root, 'books', 'corpus'), { recursive: true })
    await writeFile(join(root, 'books', 'corpus', 'chapter-1.en.md'), '# Chapter 1\n\nen body')
    await writeFile(join(root, 'books', 'corpus', 'chapter-2.en.md'), '# Chapter 2\n\nen body')
    await writeFile(join(root, 'books', 'corpus', 'index.md'), '# Index\n\nnot a chapter')

    const book = await readBookContent(root, 'books/corpus', { content: true })

    expect(book.assembled).toBe(false)
    expect(book.title).toBe('corpus')
    expect(book.frontmatter).toEqual({})
    expect(book.content).toBeUndefined()
    expect(book.chapters.map((chapter) => chapter.num)).toEqual([1, 2])
  })

  it('refuses a directory that holds neither a book nor chapters', async () => {
    await mkdir(join(root, 'docs'), { recursive: true })
    await writeFile(join(root, 'docs', 'notes.md'), '# Notes\n\nprose')

    await expect(readBookContent(root, 'docs')).rejects.toThrow(
      /Book not found: docs .*no chapters under docs/,
    )
  })

  it('falls back to the heading when the frontmatter has no title', async () => {
    const dir = await writeBook('book', '# Fallback\n\nbody')
    expect((await readBookContent(root, dir)).title).toBe('Fallback')
  })
})

describe('readChapterContent', () => {
  it('returns { num, title, body } for one chapter', async () => {
    const dir = await writeBook('book')
    await writeChapters(dir, { 'chapter-2.md': '# Chapter 2: Hiss\n\nHiss, not silence.' })

    const chapter = await readChapterContent(root, dir, 2)

    expect(chapter).toEqual({
      num: 2,
      title: 'Chapter 2: Hiss',
      body: 'Hiss, not silence.',
      file: 'book/chapters/chapter-2.md',
    })
  })

  it('numbers a corpus from the heading when no file name carries a number', async () => {
    const dir = await writeBook('book')
    await writeChapters(dir, { 'arrival.md': '# Chapter 1: Arrival\n\nbody' })

    expect((await readChapterContent(root, dir, 1)).title).toBe('Chapter 1: Arrival')
  })

  it('reads the sample2 layout: chapters/book/book.md + chapters/<lang>/chapter-N.md', async () => {
    await mkdir(join(root, 'chapters', 'book'), { recursive: true })
    await writeFile(join(root, 'chapters', 'book', 'book.md'), BOOK_MD)
    for (const lang of ['en', 'ru']) {
      await mkdir(join(root, 'chapters', lang), { recursive: true })
      await writeFile(
        join(root, 'chapters', lang, 'chapter-1.md'),
        lang === 'en' ? '# Chapter 1\n\nen body' : '# Глава 1\n\nru body',
      )
    }

    const book = await readBookContent(root, 'chapters/book')
    expect(book.chapters).toHaveLength(2)
    expect((await readChapterContent(root, 'chapters/book', 1, { lang: 'ru' })).body).toBe(
      'ru body',
    )
  })

  it('disambiguates a repeated number by lang', async () => {
    const dir = await writeBook('book')
    await mkdir(join(root, dir, 'chapters', 'en'), { recursive: true })
    await mkdir(join(root, dir, 'chapters', 'ru'), { recursive: true })
    await writeFile(join(root, dir, 'chapters', 'en', 'chapter-1.md'), '# Chapter 1\n\nen body')
    await writeFile(join(root, dir, 'chapters', 'ru', 'chapter-1.md'), '# Глава 1\n\nru body')

    await expect(readChapterContent(root, dir, 1)).rejects.toThrow(/ambiguous/)
    await expect(readChapterContent(root, dir, 1)).rejects.toThrow(/pass 'lang'/)

    const en = await readChapterContent(root, dir, 1, { lang: 'en' })
    expect(en.body).toBe('en body')
    expect(en.lang).toBe('en')
    expect((await readChapterContent(root, dir, 1, { lang: 'ru' })).body).toBe('ru body')
  })

  it('lists the available chapters when the number is missing', async () => {
    const dir = await writeBook('book')
    await writeChapters(dir, { 'chapter-1.md': '# Chapter 1\n\nbody' })

    await expect(readChapterContent(root, dir, 9)).rejects.toThrow(
      /Chapter 9 not found in book — available chapters: 1/,
    )
  })

  it('reports a missing book instead of an empty chapter', async () => {
    await expect(readChapterContent(root, 'missing', 1)).rejects.toThrow(/Book not found/)
  })

  it('reads a chapter of an unassembled corpus', async () => {
    await mkdir(join(root, 'books', 'corpus'), { recursive: true })
    await writeFile(join(root, 'books', 'corpus', 'chapter-1.en.md'), '# Chapter 1\n\nen body')
    await writeFile(join(root, 'books', 'corpus', 'chapter-1.ru.md'), '# Глава 1\n\nru body')

    const chapter = await readChapterContent(root, 'books/corpus', 1, { lang: 'ru' })

    expect(chapter).toEqual({
      num: 1,
      title: 'Глава 1',
      body: 'ru body',
      file: join('books', 'corpus', 'chapter-1.ru.md'),
      lang: 'ru',
    })
  })
})

describe('readProjectText', () => {
  it('reads a project file and refuses to escape the root', async () => {
    await writeFile(join(root, 'note.txt'), 'hello')
    expect(await readProjectText(root, 'note.txt')).toBe('hello')
    await expect(readProjectText(root, '../note.txt')).rejects.toThrow(/Path traversal/)
  })
})
