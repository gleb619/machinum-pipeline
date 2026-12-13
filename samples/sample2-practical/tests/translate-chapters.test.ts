import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { lintLineParity, translateBlockLines } from '@mt/tools'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { BOOK_DIR, clean, lintParity, normalizeBook, privateSampleRoot, run } from './helpers.js'

let root: string
let normalizedDir: string
let ruDir: string
let schemaDir: string
let preparedDir: string
let glossary: string
let titles: string
let promptLog: string

let hasFailure = false

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/

/** Compare the translated body, not the EN metadata the RU chapter does not carry. */
function withoutFrontmatter(markdown: string): string {
  return markdown.replace(FRONTMATTER, '')
}

/** Seed `@prepared` from `@normalized`, then fixate every chapter in one pass. */
function seedAndFixate(env: Record<string, string> = {}, timeout = 120_000): void {
  run('03-preparation.ts', { pipeline: 'seedPrepared', env, cwd: root, timeout })
  run('03-preparation.ts', { pipeline: 'fixate', env, cwd: root, timeout })
}

async function cleanup(): Promise<void> {
  await clean(
    ruDir,
    schemaDir,
    preparedDir,
    glossary,
    titles,
    normalizedDir,
    promptLog,
    join(root, '.mt'),
  )
}

beforeAll(async () => {
  root = await privateSampleRoot('translate-chapters')
  const chapters = join(root, 'chapters')
  normalizedDir = join(chapters, 'normalized')
  ruDir = join(chapters, 'ru')
  schemaDir = join(chapters, 'schema')
  preparedDir = join(chapters, 'prepared')
  glossary = join(chapters, 'glossary.json')
  titles = join(chapters, 'titles.json')
  promptLog = join(root, '.mt-translate-prompts.jsonl')

  await cleanup()
  const scoped = { MT_ONLY_CHAPTERS: '1,2' }
  // Preparation reads `@normalized` only, so phase 01 has to have produced it.
  normalizeBook(scoped, root)
  run('03-preparation.ts', { pipeline: 'summary', env: scoped, cwd: root })
  run('03-preparation.ts', { pipeline: 'glossary', env: scoped, cwd: root })
  seedAndFixate(scoped)
  run('04-translation.ts', {
    pipeline: 'translateChunks',
    env: { ...scoped, MT_TRANSLATE_PROMPT_LOG: promptLog },
    cwd: root,
  })
  run('04-translation.ts', { pipeline: 'translateTitles', env: scoped, cwd: root })
}, 180_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (!hasFailure) await clean(root)
})

describe('translate-chapters', () => {
  it('writes one RU chapter per selected chapter', async () => {
    expect((await readdir(ruDir)).filter((file) => file.endsWith('.md')).sort()).toEqual([
      'chapter1.md',
      'chapter2.md',
    ])
  })

  it('prepares fixated chapter markdown without a JSONL sidecar', async () => {
    const prepared = await readFile(join(preparedDir, 'chapter1.md'), 'utf-8')
    expect(prepared.trim()).toBe(
      (await readFile(join(normalizedDir, 'chapter1.md'), 'utf-8')).trim(),
    )
    await expect(readdir(join(schemaDir, 'chunks'))).rejects.toThrow()
  })

  it('keeps rerunning preparation byte-identical', async () => {
    const before = await readFile(join(preparedDir, 'chapter1.md'), 'utf-8')
    seedAndFixate({ MT_ONLY_CHAPTERS: '1,2' })
    const after = await readFile(join(preparedDir, 'chapter1.md'), 'utf-8')
    expect(after).toBe(before)
  })

  it('keeps prepared EN/RU line parity', async () => {
    for (const name of ['chapter1.md', 'chapter2.md']) {
      const en = await readFile(join(preparedDir, name), 'utf-8')
      const ru = await readFile(join(ruDir, name), 'utf-8')
      const report = lintLineParity(withoutFrontmatter(en), ru)
      expect(report.ok, JSON.stringify(report.issues.slice(0, 3))).toBe(true)
      expect(report.cyrillicRatio).toBeGreaterThan(0.5)
    }
  })

  it('pastes the translated titles into the ru chapter docs (no titles.json)', async () => {
    const chapter1 = await readFile(join(ruDir, 'chapter1.md'), 'utf-8')
    expect(chapter1.split('\n')[0]).toBe('# слово 1: слово слово')
    // surgical paste: no frontmatter block is added to a frontmatter-less chapter
    expect(chapter1.startsWith('---')).toBe(false)
    await expect(readFile(titles, 'utf-8')).rejects.toThrow()
  })

  it('translates no titles in the body stage', async () => {
    const prompts = (await readFile(promptLog, 'utf-8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { system: string; user: string })
    expect(prompts.some((prompt) => prompt.system.includes('The text is a chapter title'))).toBe(
      false,
    )
  })

  it('injects the glossary and the chapter summary into the prompts', async () => {
    const prompts = (await readFile(promptLog, 'utf-8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { system: string; user: string })
    const nadia = prompts.find((prompt) => prompt.user.includes('Nadia'))
    if (!nadia) throw new Error('no prompt for a Nadia Okonkwo line')
    expect(nadia.system).toContain('Nadia')
    expect(nadia.system).toContain('Chapter summary (context only')
  })

  it('logs the resolved context slots per chapter', async () => {
    const runsDir = join(root, '.mt', 'runs')
    const files = (await readdir(runsDir, { recursive: true })).filter((file) =>
      file.endsWith('.log'),
    )
    const logs = await Promise.all(files.map((file) => readFile(join(runsDir, file), 'utf-8')))
    expect(logs.join('\n')).toMatch(/\[translate\] chapter=1 slots=.*summary/)
  })

  it('passes the standalone parity linter', () => {
    const result = lintParity(preparedDir, ruDir)
    expect(result.stdout).toContain('OK: 2 chapter(s)')
    expect(result.status).toBe(0)
  })

  it('lints a book translated straight from books/book2', () => {
    const result = lintParity(BOOK_DIR, ruDir, { MT_ONLY_CHAPTERS: '1,2' })
    expect(result.stdout, result.stderr).not.toContain('RU file missing')
    expect(result.stdout).toContain('OK: 2 chapter(s)')
    expect(result.status).toBe(0)
  })

  it('supports a retry after a bad mock reply', async () => {
    await clean(ruDir, promptLog, join(root, '.mt'))
    seedAndFixate({ MT_ONLY_CHAPTERS: '1' })
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: {
        MT_ONLY_CHAPTERS: '1',
        MT_MOCK_FLAKY: '1',
        MT_TRANSLATE_PROMPT_LOG: promptLog,
      },
      cwd: root,
    })
    expect((await readdir(ruDir)).filter((file) => file.endsWith('.md'))).toEqual(['chapter1.md'])
    const prompts = (await readFile(promptLog, 'utf-8')).trim().split('\n')
    expect(prompts.length).toBeGreaterThan(3)
  }, 60_000)

  it('translates the whole book in block mode within the request budget', async () => {
    await clean(ruDir, promptLog, join(root, '.mt'))
    normalizeBook({}, root)
    seedAndFixate()
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: {
        MT_TRANSLATE_BLOCK_LINES: '40',
        MT_TRANSLATE_SLOTS: 'glossary',
        MT_TRANSLATE_PROMPT_LOG: promptLog,
      },
      cwd: root,
      timeout: 120_000,
    })
    const calls = (await readFile(promptLog, 'utf-8')).trim().split('\n').filter(Boolean).length
    expect(calls).toBeLessThanOrEqual(30)
    const result = lintParity(preparedDir, ruDir)
    expect(result.status, result.stdout).toBe(0)
  }, 180_000)

  it('defaults the body block size to 6 and lets an explicit env override win', () => {
    expect(translateBlockLines({})).toBe(6)
    expect(translateBlockLines({ MT_TRANSLATE_BLOCK_LINES: '3' })).toBe(3)
  })

  it('uses the mt.json body settings when the env is unset', async () => {
    await clean(ruDir, promptLog, join(root, '.mt'))
    seedAndFixate({ MT_ONLY_CHAPTERS: '1' })
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: { MT_ONLY_CHAPTERS: '1' },
      cwd: root,
    })
    const runsDir = join(root, '.mt', 'runs')
    const files = (await readdir(runsDir, { recursive: true })).filter((file) =>
      file.endsWith('.log'),
    )
    const logs = await Promise.all(files.map((file) => readFile(join(runsDir, file), 'utf-8')))
    expect(logs.join('\n').match(/\[translate\] block=6 conc=3 terms=off/g) ?? []).toHaveLength(1)
  }, 60_000)

  it('warns once when the block size exceeds the measured safe size', async () => {
    await clean(ruDir, promptLog, join(root, '.mt'))
    seedAndFixate({ MT_ONLY_CHAPTERS: '1' })
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: { MT_ONLY_CHAPTERS: '1', MT_TRANSLATE_BLOCK_LINES: '9' },
      cwd: root,
    })
    const runsDir = join(root, '.mt', 'runs')
    const files = (await readdir(runsDir, { recursive: true })).filter((file) =>
      file.endsWith('.log'),
    )
    const logs = await Promise.all(files.map((file) => readFile(join(runsDir, file), 'utf-8')))
    expect(logs.join('\n').match(/blockLines=9/g) ?? []).toHaveLength(1)
  }, 60_000)
})
