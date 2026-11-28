import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { chapterFiles, chapterNumberOfFile, sourceText, targetText } from '../lib/parity.js'
import { SAMPLE_DIR, TSX_BIN } from './helpers.js'

const roots: string[] = []

async function makeDir(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-parity-'))
  roots.push(root)
  return root
}

async function writeChapter(dir: string, name: string, text: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, name), text, 'utf-8')
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const EN_CHAPTER = '# Chapter 1\n\nHello world.\n\nSecond line.\n'
const RU_CHAPTER = '# Глава 1\n\nПривет мир.\n\nВторая строка.\n'

describe('chapterNumberOfFile', () => {
  it('reads the number of both chapter layouts', () => {
    expect(chapterNumberOfFile('chapter1.md')).toBe(1)
    expect(chapterNumberOfFile('chapter-1.en.md')).toBe(1)
    expect(chapterNumberOfFile('chapter_21.md')).toBe(21)
  })

  it('rejects the files that are not chapters', () => {
    expect(chapterNumberOfFile('index.md')).toBeUndefined()
    expect(chapterNumberOfFile('plot.md')).toBeUndefined()
    expect(chapterNumberOfFile('chapter.md')).toBeUndefined()
  })
})

describe('chapterFiles', () => {
  it('keys the chapters by number and skips the files without one', async () => {
    const dir = await makeDir()
    await writeChapter(dir, 'chapter-1.en.md', EN_CHAPTER)
    await writeChapter(dir, 'chapter-2.en.md', EN_CHAPTER)
    await writeChapter(dir, 'index.md', '# Index')
    const files = await chapterFiles(dir)
    expect([...files.keys()]).toEqual([1, 2])
    expect(files.get(1)).toBe(join(dir, 'chapter-1.en.md'))
  })

  it('prefers the normalized layout when a directory holds both', async () => {
    const dir = await makeDir()
    await writeChapter(dir, 'chapter-1.en.md', EN_CHAPTER)
    await writeChapter(dir, 'chapter1.md', EN_CHAPTER)
    const files = await chapterFiles(dir)
    expect(files.get(1)).toBe(join(dir, 'chapter1.md'))
  })
})

describe('sourceText', () => {
  it('drops the frontmatter and the chunk separators', () => {
    const raw = '---\ntitle: One\n---\n\nFirst part.\n\n---\n\nSecond part.\n'
    expect(sourceText(raw)).toBe('First part.\n\nSecond part.')
  })

  it('keeps a chapter without separators as it is', () => {
    expect(sourceText('# Chapter 1\n\nBody.\n')).toBe('# Chapter 1\n\nBody.')
  })
})

describe('targetText', () => {
  it('trims the trailing newline the chapter target does not write', () => {
    expect(targetText('# Глава 1\n\nТекст.\n')).toBe('# Глава 1\n\nТекст.')
  })

  it('keeps a scene break the translation may contain', () => {
    expect(targetText('A\n\n---\n\nB')).toBe('A\n\n---\n\nB')
  })
})

describe('lint-parity script', () => {
  function lint(enDir: string, ruDir: string, env: Record<string, string> = {}) {
    return spawnSync(TSX_BIN, ['lint-parity.ts', enDir, ruDir], {
      cwd: SAMPLE_DIR,
      encoding: 'utf-8',
      env: { ...process.env, ...env },
    })
  }

  it('pairs a book translated straight from books/book2', async () => {
    const enDir = await makeDir()
    const ruDir = await makeDir()
    await writeChapter(enDir, 'chapter-1.en.md', EN_CHAPTER)
    await writeChapter(enDir, 'index.md', '# Index')
    await writeChapter(ruDir, 'chapter1.md', RU_CHAPTER)

    const result = lint(enDir, ruDir)

    expect(result.stdout).not.toContain('RU file missing')
    expect(result.stdout).toContain('OK: 1 chapter(s)')
    expect(result.status).toBe(0)
  })

  it('reports a chapter without a counterpart', async () => {
    const enDir = await makeDir()
    const ruDir = await makeDir()
    await writeChapter(enDir, 'chapter-1.en.md', EN_CHAPTER)
    await writeChapter(enDir, 'chapter-2.en.md', EN_CHAPTER)
    await writeChapter(ruDir, 'chapter1.md', RU_CHAPTER)

    const result = lint(enDir, ruDir)

    expect(result.stdout).toContain('RU chapter missing')
    expect(result.stdout).toContain('FAIL: parity errors')
    expect(result.status).toBe(1)
  })

  it('narrows the corpus to the selected chapters', async () => {
    const enDir = await makeDir()
    const ruDir = await makeDir()
    await writeChapter(enDir, 'chapter-1.en.md', EN_CHAPTER)
    await writeChapter(enDir, 'chapter-2.en.md', EN_CHAPTER)
    await writeChapter(ruDir, 'chapter1.md', RU_CHAPTER)

    const result = lint(enDir, ruDir, { MT_ONLY_CHAPTERS: '1' })

    expect(result.stdout).toContain('OK: 1 chapter(s)')
    expect(result.stdout).not.toContain('RU chapter missing')
    expect(result.status).toBe(0)
  })

  it('fails on a line count mismatch', async () => {
    const enDir = await makeDir()
    const ruDir = await makeDir()
    await writeChapter(enDir, 'chapter1.md', EN_CHAPTER)
    await writeChapter(ruDir, 'chapter1.md', '# Глава 1\n\nПривет мир.\n')

    const result = lint(enDir, ruDir)

    expect(result.stdout).toContain('line-count')
    expect(result.stdout).toContain('FAIL: parity errors')
    expect(result.status).toBe(1)
  })

  it('exits 2 on a directory it cannot read', async () => {
    const ruDir = await makeDir()
    await writeChapter(ruDir, 'chapter1.md', RU_CHAPTER)

    const result = lint(join(ruDir, 'missing'), ruDir)

    expect(result.stderr).toContain('cannot read')
    expect(result.status).toBe(2)
  })
})
