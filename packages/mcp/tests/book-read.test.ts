import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { handleResourcesRead, handleToolsCall, handleToolsList } from '../src/handlers.js'

const BOOK_MD = [
  '---',
  'title: "The Quiet Signal"',
  'chapterCount: 2',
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

const created: string[] = []

afterEach(async () => {
  while (created.length > 0) {
    const dir = created.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

/** A throwaway project with one assembled book (`books/book2/book.md`) and two chapters. */
async function createProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-mcp-book-'))
  created.push(root)
  const bookDir = join(root, 'books', 'book2')
  await mkdir(join(bookDir, 'book'), { recursive: true })
  await writeFile(join(bookDir, 'book', 'book.md'), BOOK_MD)
  await mkdir(join(bookDir, 'chapters'), { recursive: true })
  await writeFile(
    join(bookDir, 'chapters', 'chapter-1.md'),
    '# Chapter 1: Arrival\n\nThe rain came off the bay all morning.',
  )
  await writeFile(
    join(bookDir, 'chapters', 'chapter-2.md'),
    '# Chapter 2: Hiss\n\nHiss, not silence.',
  )
  return root
}

interface ToolCall {
  text: string
  isError: boolean
  data: unknown
}

/** Call a tool and decode its JSON payload (errors keep the raw message). */
async function callTool(
  name: string,
  args: Record<string, unknown>,
  projectRoot: string,
): Promise<ToolCall> {
  const result = await handleToolsCall({ name, arguments: args }, projectRoot)
  const text = result.content[0]?.text ?? ''
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    data = undefined
  }
  return { text, isError: result.isError === true, data }
}

describe('MCP tool surface for book/chapter reads', () => {
  it('lists book.read and chapter.read with their required arguments', () => {
    const tools = handleToolsList().tools
    const book = tools.find((tool) => tool.name === 'book.read')
    const chapter = tools.find((tool) => tool.name === 'chapter.read')

    expect(book?.inputSchema.required).toEqual(['path'])
    expect(book?.inputSchema.properties.content?.type).toBe('boolean')
    expect(chapter?.inputSchema.required).toEqual(['path', 'num'])
    expect(chapter?.inputSchema.properties.num?.type).toBe('number')
  })
})

describe('book.read', () => {
  it('lists the chapters of a fixture book', async () => {
    const root = await createProject()
    const call = await callTool('book.read', { path: 'books/book2' }, root)

    expect(call.isError).toBe(false)
    expect(call.data).toMatchObject({
      path: join('books', 'book2', 'book'),
      title: 'The Quiet Signal',
      frontmatter: { title: 'The Quiet Signal', chapterCount: 2 },
    })
    const book = call.data as { chapters: unknown[]; content?: string }
    expect(book.chapters).toHaveLength(2)
    expect(book.content).toBeUndefined()
  })

  it('includes the assembled markdown when content is true', async () => {
    const root = await createProject()
    const call = await callTool('book.read', { path: 'books/book2', content: true }, root)

    expect(call.isError).toBe(false)
    expect((call.data as { content?: string }).content).toContain('# Chapter 1: Arrival')
  })

  it('reports a missing book as an error', async () => {
    const root = await createProject()
    const call = await callTool('book.read', { path: 'books/missing' }, root)

    expect(call.isError).toBe(true)
    expect(call.text).toContain('Book not found: books/missing')
  })

  it('rejects a path outside the project root', async () => {
    const root = await createProject()
    const call = await callTool('book.read', { path: '../outside' }, root)

    expect(call.isError).toBe(true)
    expect(call.text).toContain('Path traversal')
  })

  it('rejects a missing path argument', async () => {
    const root = await createProject()
    const call = await callTool('book.read', {}, root)

    expect(call.isError).toBe(true)
    expect(call.text).toContain("'path' must be a non-empty string")
  })
})

describe('chapter.read', () => {
  it('returns { num, title, body } for one chapter', async () => {
    const root = await createProject()
    const call = await callTool('chapter.read', { path: 'books/book2', num: 2 }, root)

    expect(call.isError).toBe(false)
    expect(call.data).toEqual({
      num: 2,
      title: 'Chapter 2: Hiss',
      body: 'Hiss, not silence.',
      file: join('books', 'book2', 'chapters', 'chapter-2.md'),
    })
  })

  it('reports a missing chapter with the available numbers', async () => {
    const root = await createProject()
    const call = await callTool('chapter.read', { path: 'books/book2', num: 7 }, root)

    expect(call.isError).toBe(true)
    expect(call.text).toContain('Chapter 7 not found')
    expect(call.text).toContain('available chapters: 1, 2')
  })

  it('rejects a non-integer chapter number', async () => {
    const root = await createProject()
    const call = await callTool('chapter.read', { path: 'books/book2', num: 1.5 }, root)

    expect(call.isError).toBe(true)
    expect(call.text).toContain("'num' must be a non-negative integer")
  })

  it('rejects a missing chapter number', async () => {
    const root = await createProject()
    const call = await callTool('chapter.read', { path: 'books/book2' }, root)

    expect(call.isError).toBe(true)
    expect(call.text).toContain("'num' must be a non-negative integer")
  })
})

describe('book.read / chapter.read on a corpus that was never assembled', () => {
  /** A project holding only source chapters, plus one `empty/` dir holding no book. */
  async function createCorpusProject(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'mt-mcp-corpus-'))
    created.push(root)
    const dir = join(root, 'books', 'corpus')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'chapter-1.en.md'), '# Chapter 1: Arrival\n\nen body')
    await writeFile(join(dir, 'chapter-1.ru.md'), '# Глава 1\n\nru body')
    await writeFile(join(dir, 'index.md'), '# Index\n\nnot a chapter')
    await mkdir(join(root, 'empty'), { recursive: true })
    await writeFile(join(root, 'empty', 'notes.md'), '# Notes\n\nprose')
    return root
  }

  it('indexes the corpus without a book.md', async () => {
    const root = await createCorpusProject()
    const call = await callTool('book.read', { path: 'books/corpus', content: true }, root)

    expect(call.isError).toBe(false)
    expect(call.data).toMatchObject({
      path: join('books', 'corpus'),
      assembled: false,
      title: 'corpus',
      frontmatter: {},
    })
    const book = call.data as { chapters: { num: number }[]; content?: string }
    expect(book.chapters).toHaveLength(2)
    expect(book.content).toBeUndefined()
  })

  it('reads one chapter of the corpus, disambiguated by lang', async () => {
    const root = await createCorpusProject()
    const call = await callTool('chapter.read', { path: 'books/corpus', num: 1, lang: 'ru' }, root)

    expect(call.isError).toBe(false)
    expect(call.data).toMatchObject({ num: 1, title: 'Глава 1', body: 'ru body' })
  })

  it('reports a directory that holds neither a book nor chapters', async () => {
    const root = await createCorpusProject()
    const call = await callTool('book.read', { path: 'empty' }, root)

    expect(call.isError).toBe(true)
    expect(call.text).toContain('Book not found: empty')
    expect(call.text).toContain('no chapters under empty')
  })
})

describe('resources/read — book and chapter URIs', () => {
  it('serves a book URI through the shared resolver', async () => {
    const root = await createProject()
    const result = await handleResourcesRead({ uri: 'mt://book/books/book2' }, root)

    const data = JSON.parse(result.contents[0]?.text ?? '{}') as {
      title: string
      chapters: unknown[]
    }
    expect(data.title).toBe('The Quiet Signal')
    expect(data.chapters).toHaveLength(2)
  })

  it('serves a chapter URI with its number', async () => {
    const root = await createProject()
    const result = await handleResourcesRead({ uri: 'mt://chapter/books/book2?num=1' }, root)

    const data = JSON.parse(result.contents[0]?.text ?? '{}') as { num: number; body: string }
    expect(data.num).toBe(1)
    expect(data.body).toBe('The rain came off the bay all morning.')
  })

  it('rejects a chapter URI without a valid num', async () => {
    const root = await createProject()
    await expect(handleResourcesRead({ uri: 'mt://chapter/books/book2' }, root)).rejects.toThrow(
      /expected \?num=/,
    )
  })
})
