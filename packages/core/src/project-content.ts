import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { chapterHeadingNumber } from './chapters.js'
import { Chapter } from './types/domain.js'

/**
 * Project content readers (UC041, shared with the MCP `resources/read` work T211).
 *
 * Everything here is anchored at the project root and only ever reads inside it:
 * `resolveProjectPath` rejects absolute paths and `..` segments, so a value that
 * arrived over JSON-RPC cannot escape the project it was called for.
 *
 * The book reader understands the layout the `book://` target writes
 * (`<dir>/book.md`) plus the chapter corpus next to it (`<root>/chapters/**`,
 * the `chapter://` naming rules). It deliberately does not shell out or walk the
 * whole project root: only the candidate chapter roots are scanned.
 */

/** One chapter of a book, as listed by {@link readBookContent}. */
export interface BookChapterEntry {
  /** Chapter number from the file name (or the `# Chapter N` heading). */
  num: number | undefined
  title: string
  /** Chapter file path relative to the project root. */
  file: string
  /** Language folder (`chapters/en/…`) or inline code (`chapter-1.en.md`). */
  lang?: string
}

/** Result of {@link readBookContent}. */
export interface BookReadResult {
  /** Book directory, relative to the project root. */
  path: string
  title: string
  /** False when the directory holds only a chapter corpus: no `book.md` was assembled yet. */
  assembled: boolean
  /** Book markdown frontmatter (`title`, `chapterCount`, `wordCount`, …); `{}` when unassembled. */
  frontmatter: Record<string, unknown>
  chapters: BookChapterEntry[]
  /**
   * Full book markdown — only when `content: true` was requested and the book is
   * assembled (an unassembled corpus has no book text to serve).
   */
  content?: string
}

/** Result of {@link readChapterContent}. */
export interface ChapterReadResult {
  num: number
  title: string
  /** Markdown below the chapter H1. */
  body: string
  /** Chapter file path relative to the project root. */
  file: string
  lang?: string
}

/** A located book artifact: its markdown file and the directory holding it. */
interface LocatedBook {
  file: string
  dir: string
  /** Book directory relative to the project root. */
  id: string
  /** False for a chapter-only directory: located without a `book.md`. */
  assembled: boolean
  /** Chapter roots to scan; `undefined` = the full assembled-book ladder. */
  roots?: string[]
}

/** A discovered chapter file plus the text it was read for. */
interface ChapterFile {
  file: string
  num: number
  lang?: string
  text: string
}

/**
 * Resolve `requested` against `root`, keeping the result inside `root`.
 * Absolute paths and `..` segments are rejected outright.
 */
export function resolveProjectPath(root: string, requested: string): string {
  const trimmed = requested.trim()
  if (trimmed === '') throw new Error('Path must be a non-empty string')
  if (isAbsolute(trimmed)) {
    throw new Error(`Absolute paths are not allowed: ${requested}`)
  }
  if (trimmed.split(/[\\/]/).includes('..')) {
    throw new Error(`Path traversal is not allowed: ${requested}`)
  }

  const base = resolve(root)
  const target = resolve(base, trimmed)
  const rel = relative(base, target)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Path outside project root: ${requested}`)
  }
  return target
}

/** Read one project file (the content seam shared with `resources/read`). */
export async function readProjectText(root: string, requested: string): Promise<string> {
  return readFile(resolveProjectPath(root, requested), 'utf-8')
}

/**
 * Read the assembled book (`book.md`) of a project path plus its chapter index.
 *
 * `requested` is a project-relative directory (or the `book.md` itself). A
 * directory holding no `book.md` also matches the `book://` layout, where the
 * artifact lives one level deeper (`<dir>/book/book.md`), and — as a chapter
 * corpus that was never assembled — is served as an index with
 * `assembled: false`.
 */
export async function readBookContent(
  projectRoot: string,
  requested: string,
  options: { content?: boolean } = {},
): Promise<BookReadResult> {
  const book = await locateBook(projectRoot, requested)
  const markdown = book.assembled ? await readFile(book.file, 'utf-8') : ''
  const frontmatter = parseFrontmatter(markdown)
  const chapters = await listBookChapters(projectRoot, book)

  const declared = frontmatter.title
  const title =
    typeof declared === 'string' && declared.trim() !== ''
      ? declared.trim()
      : chapterTitle(markdown) || basename(book.dir)

  return {
    path: book.id,
    title,
    assembled: book.assembled,
    frontmatter,
    chapters,
    ...(options.content && book.assembled ? { content: markdown } : {}),
  }
}

/**
 * Read one chapter (`{ num, title, body }`) of a project book.
 *
 * `lang` narrows a corpus that holds the same chapter number in several
 * languages; without it an ambiguous number is an error, never a silent pick.
 */
export async function readChapterContent(
  projectRoot: string,
  requested: string,
  num: number,
  options: { lang?: string } = {},
): Promise<ChapterReadResult> {
  const book = await locateBook(projectRoot, requested)
  const chapters = await discoverBookChapters(projectRoot, book)
  const matching = chapters.filter(
    (chapter) =>
      chapter.num === num && (options.lang === undefined || chapter.lang === options.lang),
  )

  if (matching.length === 0) {
    const available = [...new Set(chapters.map((chapter) => chapter.num))].sort((a, b) => a - b)
    throw new Error(
      `Chapter ${num} not found in ${book.id}` +
        `${options.lang === undefined ? '' : ` (lang '${options.lang}')`}` +
        ` — available chapters: ${available.join(', ') || 'none'}`,
    )
  }
  if (matching.length > 1) {
    const langs = matching.map((chapter) => chapter.lang ?? '(no lang)')
    throw new Error(
      `Chapter ${num} is ambiguous in ${book.id}: found in ${langs.join(', ')} — pass 'lang' to choose one`,
    )
  }

  const [doc] = matching
  if (!doc) throw new Error(`Chapter ${num} not found in ${book.id}`)
  return {
    num: doc.num,
    title: chapterTitle(doc.text),
    body: chapterBody(doc.text),
    file: doc.file,
    ...(doc.lang === undefined ? {} : { lang: doc.lang }),
  }
}

// -- Book location -----------------------------------------------------------

/**
 * Resolve a book directory (or `book.md`) to the artifact `book://` wrote.
 *
 * A directory without a `book.md` still qualifies when it holds a chapter
 * corpus of its own (`<dir>/chapters` or `<dir>`): source chapters are
 * readable long before anything is assembled. That fallback is scanned
 * narrowly — only those two roots — so an unrelated directory can never be
 * resolved to the project's `chapters/` corpus.
 */
async function locateBook(projectRoot: string, requested: string): Promise<LocatedBook> {
  const target = resolveProjectPath(projectRoot, requested)
  const info = await stat(target).catch(() => undefined)

  const candidates: string[] = []
  if (info?.isFile()) {
    if (!target.toLowerCase().endsWith('.md')) {
      throw new Error(`Book not found: ${requested} (expected a directory or a markdown file)`)
    }
    candidates.push(target)
  } else {
    candidates.push(join(target, 'book.md'), join(target, 'book', 'book.md'))
  }

  for (const candidate of candidates) {
    const isFile = await stat(candidate)
      .then((stats) => stats.isFile())
      .catch(() => false)
    if (!isFile) continue
    const dir = dirname(candidate)
    return {
      file: candidate,
      dir,
      id: relative(projectRoot, dir) || basename(dir),
      assembled: true,
    }
  }

  if (info?.isDirectory()) {
    const corpus: LocatedBook = {
      file: '',
      dir: target,
      id: relative(projectRoot, target) || basename(target),
      assembled: false,
      roots: [join(target, 'chapters'), target],
    }
    if ((await discoverBookChapters(projectRoot, corpus)).length > 0) return corpus
  }

  const looked = candidates.map((candidate) => relative(projectRoot, candidate)).join(', ')
  throw new Error(
    `Book not found: ${requested} (looked for ${looked}, and no chapters under ${requested})`,
  )
}

// -- Chapters ----------------------------------------------------------------

const CHAPTER_FILE_RE = /^chapter[-_ ]?(\d+)(?:[._-]([a-z]{2,3}))?\.md$/i

/** Chapter summary lines: title + identity, no bodies. */
async function listBookChapters(
  projectRoot: string,
  book: LocatedBook,
): Promise<BookChapterEntry[]> {
  const chapters = await discoverBookChapters(projectRoot, book)
  return chapters.map((chapter) => ({
    num: chapter.num,
    title: chapterTitle(chapter.text),
    file: chapter.file,
    ...(chapter.lang === undefined ? {} : { lang: chapter.lang }),
  }))
}

/**
 * Chapter files of the book, in `lang` -> `num` -> `file` order.
 *
 * Candidate roots are tried in order and the first one that yields a chapter
 * wins: `<book>/chapters`, `<book>/../chapters`, `<root>/chapters`, then the
 * book directory itself (flat layout). Only those roots are scanned — never the
 * whole project root. An unassembled book passes its own narrowed root list.
 */
async function discoverBookChapters(
  projectRoot: string,
  book: LocatedBook,
): Promise<ChapterFile[]> {
  const roots = book.roots ?? chapterRoots(projectRoot, book.dir)
  for (const root of roots) {
    const found = await readChapterFiles(projectRoot, await markdownFiles(root))
    if (found.length > 0) {
      return found.sort((a, b) => {
        const lang = (a.lang ?? '').localeCompare(b.lang ?? '')
        if (lang !== 0) return lang
        if (a.num !== b.num) return a.num - b.num
        return a.file.localeCompare(b.file)
      })
    }
  }
  return []
}

/** Deduplicated candidate roots for the chapter corpus of a book. */
function chapterRoots(projectRoot: string, bookDir: string): string[] {
  const roots = [
    join(bookDir, 'chapters'),
    join(dirname(bookDir), 'chapters'),
    join(projectRoot, 'chapters'),
    bookDir,
  ]
  const seen = new Set<string>()
  return roots.filter((root) => {
    const key = resolve(root)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Recognize the chapters among `files`: naming carries the number
 * (`chapter7.md`, `chapter-1.en.md`); the `# Chapter N` heading is the fallback
 * only when not a single file name carries a number.
 */
async function readChapterFiles(
  projectRoot: string,
  files: ChapterSourceFile[],
): Promise<ChapterFile[]> {
  const named: ChapterFile[] = []
  for (const file of files) {
    const matched = CHAPTER_FILE_RE.exec(file.name)
    const digits = matched?.[1]
    if (digits === undefined) continue
    const num = Number.parseInt(digits, 10)
    if (!Number.isFinite(num)) continue
    named.push({
      file: relative(projectRoot, file.path),
      num,
      lang: matched?.[2] ?? langOfDir(file.relativeDir),
      text: await readFile(file.path, 'utf-8'),
    })
  }
  if (named.length > 0) return named

  const byHeading: ChapterFile[] = []
  for (const file of files) {
    const text = await readFile(file.path, 'utf-8')
    const num = chapterHeadingNumber(text)
    if (num === undefined) continue
    byHeading.push({
      file: relative(projectRoot, file.path),
      num,
      lang: langOfDir(file.relativeDir),
      text,
    })
  }
  return byHeading
}

/** A markdown file found under a chapter root. */
interface ChapterSourceFile {
  path: string
  name: string
  relativeDir: string
}

/** Recursively collect `.md` files under `root`; a missing root yields nothing. */
async function markdownFiles(root: string): Promise<ChapterSourceFile[]> {
  const found: ChapterSourceFile[] = []

  const walk = async (dir: string, relativeDir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => undefined)
    if (!entries) return
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        await walk(join(dir, entry.name), join(relativeDir, entry.name))
        continue
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
      found.push({ path: join(dir, entry.name), name: entry.name, relativeDir })
    }
  }

  await walk(root, '')
  return found
}

/** Language folder: the deepest subdirectory name (`''` at the root has none). */
function langOfDir(relativeDir: string): string | undefined {
  if (relativeDir === '') return undefined
  return relativeDir.split(sep).at(-1)
}

// -- Text helpers ------------------------------------------------------------

/** H1 title of a chapter text; `''` when the text has no heading. */
function chapterTitle(markdown: string): string {
  return new Chapter({ id: 'chapter', meta: { bookId: 'book' }, text: markdown }).title
}

/** Markdown below the H1 (all of the text when there is no heading). */
function chapterBody(markdown: string): string {
  return new Chapter({ id: 'chapter', meta: { bookId: 'book' }, text: markdown }).content
}

/**
 * Frontmatter subset written by the book compiler: a `---` block of flat
 * `key: scalar` lines. Nested YAML stays out of scope — core carries no YAML
 * dependency, and `book://` never writes it.
 */
function parseFrontmatter(markdown: string): Record<string, unknown> {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1]
  if (block === undefined) return {}

  const data: Record<string, unknown> = {}
  for (const line of block.split('\n')) {
    const entry = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line)
    if (!entry?.[1]) continue
    data[entry[1]] = parseScalar(entry[2] ?? '')
  }
  return data
}

/** One YAML scalar: JSON literals, numbers, booleans, quoted or plain strings. */
function parseScalar(raw: string): unknown {
  const value = raw.trim()
  if (value === '') return ''
  if (value === 'true' || value === 'false') return value === 'true'
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value)
  if (value.startsWith('"') || value.startsWith('[') || value.startsWith('{')) {
    try {
      return JSON.parse(value) as unknown
    } catch {
      return value
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length > 1) {
    return value.slice(1, -1)
  }
  return value
}
