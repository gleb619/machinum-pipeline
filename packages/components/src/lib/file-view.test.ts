import { describe, expect, it } from 'vitest'
import {
  chapterCounterparts,
  fileViewKind,
  isChapterMarkdown,
  jsonTableData,
  parseJsonText,
  parseJsonlText,
  splitFrontmatter,
} from './file-view'

describe('fileViewKind', () => {
  it('classifies known file extensions', () => {
    expect(fileViewKind('chapters/chapter1.md')).toBe('markdown')
    expect(fileViewKind('chapters/schema/vocabulary.json')).toBe('json')
    expect(fileViewKind('logs/input.jsonl')).toBe('jsonl')
    expect(fileViewKind('pipelines/book.yaml')).toBe('yaml')
    expect(fileViewKind('logs/run.log')).toBe('log')
    expect(fileViewKind('src/core/engine.ts')).toBe('code')
    expect(fileViewKind('notes.txt')).toBe('text')
    expect(fileViewKind('LICENSE')).toBe('text')
  })
})

describe('splitFrontmatter', () => {
  it('returns the raw header without fences and the body', () => {
    expect(
      splitFrontmatter('---\ntitle: Chapter 1\nnumber: 1\n---\n# Chapter 1\n\nBody\n'),
    ).toEqual({
      header: 'title: Chapter 1\nnumber: 1',
      body: '# Chapter 1\n\nBody\n',
    })
  })

  it('accepts CRLF and an empty header', () => {
    expect(splitFrontmatter('---\r\ntitle: One\r\n---\r\nBody')).toEqual({
      header: 'title: One',
      body: 'Body',
    })
    expect(splitFrontmatter('---\n---\nBody')).toEqual({ header: '', body: 'Body' })
  })

  it('leaves text without a leading block unchanged', () => {
    expect(splitFrontmatter('# Chapter 1\nBody')).toEqual({
      header: null,
      body: '# Chapter 1\nBody',
    })
    expect(splitFrontmatter('Intro\n---\ntitle: One\n---\nBody')).toEqual({
      header: null,
      body: 'Intro\n---\ntitle: One\n---\nBody',
    })
  })
})

describe('parseJsonText', () => {
  it('parses JSON into an unknown value', () => {
    expect(parseJsonText('{"terms":[{"term":"nadia"}]}')).toEqual({
      ok: true,
      value: { terms: [{ term: 'nadia' }] },
    })
  })

  it('reports the parser error', () => {
    const result = parseJsonText('{bad')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.length).toBeGreaterThan(0)
  })
})

describe('parseJsonlText', () => {
  it('skips blank lines and returns one value per line', () => {
    expect(parseJsonlText('{"n":1}\n\n{"n":2}\n')).toEqual({
      ok: true,
      value: [{ n: 1 }, { n: 2 }],
    })
  })

  it('reports the failing line number', () => {
    const result = parseJsonlText('{"n":1}\n\n{bad}\n')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('Line 3')
  })
})

describe('jsonTableData', () => {
  it('uses a root array of plain objects', () => {
    expect(jsonTableData([{ n: 1, ok: true }])).toEqual({
      path: '',
      rows: [{ n: 1, ok: true }],
      columns: ['n', 'ok'],
    })
  })

  it('uses the preferred terms array from vocabulary.json and glossary.json', () => {
    const vocabulary = jsonTableData({
      version: 1,
      params: { maxNgram: 4 },
      terms: [
        { term: 'nadia', count: 17, chapters: [1, 2, 3], kind: 'proper' },
        { term: 'doyle', count: 8, chapters: [1, 2, 3], kind: 'proper' },
      ],
    })

    expect(vocabulary?.path).toBe('terms')
    expect(vocabulary?.columns).toEqual(['term', 'count', 'chapters', 'kind'])
    expect(vocabulary?.rows).toHaveLength(2)

    expect(
      jsonTableData({
        terms: [{ id: 'adaeze', term: 'Adaeze', type: 'character', count: 3, ru: 'Ададзе' }],
      })?.columns,
    ).toEqual(['id', 'term', 'type', 'count', 'ru'])
  })

  it('uses chapters arrays from stats.json and quality.json', () => {
    expect(
      jsonTableData({
        version: 1,
        book: { chapters: 3 },
        chapters: [{ n: 1, words: 687, oversize: false }],
      }),
    ).toEqual({
      path: 'chapters',
      rows: [{ n: 1, words: 687, oversize: false }],
      columns: ['n', 'words', 'oversize'],
    })

    expect(
      jsonTableData({
        verdict: 'translate',
        summary: { passRate: 1 },
        chapters: [{ n: 1, pass: true, reasons: [] }],
      })?.columns,
    ).toEqual(['n', 'pass', 'reasons'])
  })

  it('uses entities arrays from entities.json and chapter1.entities.json', () => {
    expect(
      jsonTableData({
        version: 1,
        entities: [{ id: 'nadia', name: 'Nadia', kind: 'character', count: 17 }],
      })?.path,
    ).toBe('entities')
    expect(
      jsonTableData({
        n: 1,
        entities: [{ id: 'fiona', name: 'Fiona', kind: 'character', count: 5 }],
      })?.rows,
    ).toEqual([{ id: 'fiona', name: 'Fiona', kind: 'character', count: 5 }])
  })

  it('uses the toc array from book.json', () => {
    expect(
      jsonTableData({
        title: 'The Quiet Frequency',
        toc: [{ title: 'Chapter 1', anchor: 'chapter-1' }],
        warnings: [],
      }),
    ).toEqual({
      path: 'toc',
      rows: [{ title: 'Chapter 1', anchor: 'chapter-1' }],
      columns: ['title', 'anchor'],
    })
  })

  it('uses the people map from names.json and ignores metadata', () => {
    expect(
      jsonTableData({
        _comment: 'Canonical renders',
        people: {
          Nadia: { ru: 'Надя', gen: 'Нади', type: 'character' },
          Fiona: { ru: 'Файона', gen: 'Файоны', type: 'character' },
        },
      }),
    ).toEqual({
      path: 'people',
      rows: [
        { key: 'Nadia', ru: 'Надя', gen: 'Нади', type: 'character' },
        { key: 'Fiona', ru: 'Файона', gen: 'Файоны', type: 'character' },
      ],
      columns: ['key', 'ru', 'gen', 'type'],
    })
  })

  it('renders chapter-map.json and titles.json object maps', () => {
    expect(
      jsonTableData({
        '1': { orig: 1, part: 1, of: 1 },
        '2': { orig: 2, part: 1, of: 1 },
      }),
    ).toEqual({
      path: '',
      rows: [
        { key: '1', orig: 1, part: 1, of: 1 },
        { key: '2', orig: 2, part: 1, of: 1 },
      ],
      columns: ['key', 'orig', 'part', 'of'],
    })

    expect(
      jsonTableData({
        '1': { en: 'Chapter 1: The Donation', ru: 'Глава 1: Пожертвование' },
        '2': { en: 'Chapter 2: Hiss', ru: 'Глава 2: Шипение' },
      }),
    ).toEqual({
      path: '',
      rows: [
        { key: '1', en: 'Chapter 1: The Donation', ru: 'Глава 1: Пожертвование' },
        { key: '2', en: 'Chapter 2: Hiss', ru: 'Глава 2: Шипение' },
      ],
      columns: ['key', 'en', 'ru'],
    })
  })

  it('falls back to the first array of plain objects', () => {
    expect(jsonTableData({ meta: { count: 1 }, data: [{ id: 'a' }] })).toEqual({
      path: 'data',
      rows: [{ id: 'a' }],
      columns: ['id'],
    })
  })

  it('rejects values without an object table', () => {
    expect(jsonTableData([1, 2])).toBeNull()
    expect(jsonTableData('text')).toBeNull()
    expect(jsonTableData({ nested: [1, 2] })).toBeNull()
  })
})

describe('chapterCounterparts and isChapterMarkdown', () => {
  it('recognises chapter markdown paths', () => {
    expect(isChapterMarkdown('chapters/ru/chapter1.md')).toBe(true)
    expect(isChapterMarkdown('chapters/normalized/chapter1.md')).toBe(true)
    expect(isChapterMarkdown('chapters/prepared/chapter1.md')).toBe(true)
    expect(isChapterMarkdown('runs/abc/chapters/ru/chapter1.md')).toBe(true)
    expect(isChapterMarkdown('runs/abc/chapters/en/chapter1.md')).toBe(true)
    expect(isChapterMarkdown('chapters/schema/chapter1.summary.md')).toBe(false)
    expect(isChapterMarkdown('chapters/ru/chapter1.summary.md')).toBe(false)
    expect(isChapterMarkdown('chapters/book/book.md')).toBe(false)
    expect(isChapterMarkdown('notes.md')).toBe(false)
  })

  it('resolves EN and RU counterparts in fallback order', () => {
    expect(chapterCounterparts('chapters/ru/chapter1.md')).toEqual([
      { path: 'chapters/en/chapter1.md', label: 'EN' },
      { path: 'chapters/normalized/chapter1.md', label: 'EN' },
      { path: 'chapters/prepared/chapter1.md', label: 'EN' },
    ])
    expect(chapterCounterparts('chapters/normalized/chapter1.md')).toEqual([
      { path: 'chapters/ru/chapter1.md', label: 'RU' },
      { path: 'chapters/en/chapter1.md', label: 'EN' },
      { path: 'chapters/prepared/chapter1.md', label: 'EN' },
    ])
    expect(chapterCounterparts('chapters/prepared/chapter1.md')[0]).toEqual({
      path: 'chapters/ru/chapter1.md',
      label: 'RU',
    })
  })

  it('keeps the run prefix', () => {
    expect(chapterCounterparts('runs/abc/chapters/ru/chapter1.md')[0]).toEqual({
      path: 'runs/abc/chapters/en/chapter1.md',
      label: 'EN',
    })
    expect(chapterCounterparts('runs/abc/chapters/en/chapter1.md')).toEqual([
      { path: 'runs/abc/chapters/ru/chapter1.md', label: 'RU' },
    ])
  })

  it('returns no counterparts for non-chapter files', () => {
    expect(chapterCounterparts('chapters/book/book.md')).toEqual([])
  })
})
