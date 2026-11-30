import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { lintLineParity, translateBlockLines } from '@mt/tools'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CHAPTERS, SAMPLE_DIR, clean, lintParity, normalizeBook, run } from './helpers.js'

const EN_DIR = join(CHAPTERS, 'en')
const RU_DIR = join(CHAPTERS, 'ru')
const SCHEMA_DIR = join(CHAPTERS, 'schema')
const PREPARED_DIR = join(CHAPTERS, 'prepared')
const GLOSSARY = join(CHAPTERS, 'glossary.json')
const TITLES = join(CHAPTERS, 'titles.json')
const PROMPT_LOG = join(SAMPLE_DIR, '.mt-translate-prompts.jsonl')
const BOOK_DIR = resolve(SAMPLE_DIR, '../../books/book2')

let hasFailure = false

async function cleanup(): Promise<void> {
  await clean(
    RU_DIR,
    SCHEMA_DIR,
    PREPARED_DIR,
    GLOSSARY,
    TITLES,
    EN_DIR,
    PROMPT_LOG,
    join(SAMPLE_DIR, '.mt'),
  )
}

beforeAll(async () => {
  await cleanup()
  const scoped = { MT_ONLY_CHAPTERS: '1,2' }
  run('01-normalization.ts', { pipeline: 'extractEn', env: scoped })
  // Preparation reads `@normalized` only, so phase 01 has to have produced it.
  normalizeBook(scoped)
  run('03-preparation.ts', { pipeline: 'summary', env: scoped })
  run('03-preparation.ts', { pipeline: 'glossary', env: scoped })
  run('03-preparation.ts', { pipeline: 'fixateBase', env: scoped })
  run('04-translation.ts', {
    pipeline: 'translateChunks',
    env: { ...scoped, MT_TRANSLATE_PROMPT_LOG: PROMPT_LOG },
  })
  run('04-translation.ts', { pipeline: 'translateTitles', env: scoped })
}, 180_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (!hasFailure) await cleanup()
})

describe('translate-chapters', () => {
  it('writes one RU chapter per selected chapter', async () => {
    expect((await readdir(RU_DIR)).filter((file) => file.endsWith('.md')).sort()).toEqual([
      'chapter1.md',
      'chapter2.md',
    ])
  })

  it('prepares fixated chapter markdown without a JSONL sidecar', async () => {
    const prepared = await readFile(join(PREPARED_DIR, 'chapter1.md'), 'utf-8')
    expect(prepared.trim()).toBe((await readFile(join(EN_DIR, 'chapter1.md'), 'utf-8')).trim())
    await expect(readdir(join(SCHEMA_DIR, 'chunks'))).rejects.toThrow()
  })

  it('keeps rerunning preparation byte-identical', async () => {
    const before = await readFile(join(PREPARED_DIR, 'chapter1.md'), 'utf-8')
    run('03-preparation.ts', { pipeline: 'fixateBase', env: { MT_ONLY_CHAPTERS: '1,2' } })
    const after = await readFile(join(PREPARED_DIR, 'chapter1.md'), 'utf-8')
    expect(after).toBe(before)
  })

  it('keeps prepared EN/RU line parity', async () => {
    for (const name of ['chapter1.md', 'chapter2.md']) {
      const en = await readFile(join(PREPARED_DIR, name), 'utf-8')
      const ru = await readFile(join(RU_DIR, name), 'utf-8')
      const report = lintLineParity(en, ru)
      expect(report.ok, JSON.stringify(report.issues.slice(0, 3))).toBe(true)
      expect(report.cyrillicRatio).toBeGreaterThan(0.5)
    }
  })

  it('pastes the translated titles into the ru chapter docs (no titles.json)', async () => {
    const chapter1 = await readFile(join(RU_DIR, 'chapter1.md'), 'utf-8')
    expect(chapter1.split('\n')[0]).toBe('# слово 1: слово слово')
    // surgical paste: no frontmatter block is added to a frontmatter-less chapter
    expect(chapter1.startsWith('---')).toBe(false)
    await expect(readFile(TITLES, 'utf-8')).rejects.toThrow()
  })

  it('translates no titles in the body stage', async () => {
    const prompts = (await readFile(PROMPT_LOG, 'utf-8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { system: string; user: string })
    expect(prompts.some((prompt) => prompt.system.includes('The text is a chapter title'))).toBe(
      false,
    )
  })

  it('injects the glossary and the chapter summary into the prompts', async () => {
    const prompts = (await readFile(PROMPT_LOG, 'utf-8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { system: string; user: string })
    const nadia = prompts.find((prompt) => prompt.user.includes('Nadia'))
    if (!nadia) throw new Error('no prompt for a Nadia Okonkwo line')
    expect(nadia.system).toContain('Nadia')
    expect(nadia.system).toContain('Chapter summary (context only')
  })

  it('logs the resolved context slots per chapter', async () => {
    const runsDir = join(SAMPLE_DIR, '.mt', 'runs')
    const files = (await readdir(runsDir, { recursive: true })).filter((file) =>
      file.endsWith('.log'),
    )
    const logs = await Promise.all(files.map((file) => readFile(join(runsDir, file), 'utf-8')))
    expect(logs.join('\n')).toMatch(/\[translate\] chapter=1 slots=.*summary/)
  })

  it('passes the standalone parity linter', () => {
    const result = lintParity(PREPARED_DIR, RU_DIR)
    expect(result.stdout).toContain('OK: 2 chapter(s)')
    expect(result.status).toBe(0)
  })

  it('lints a book translated straight from books/book2', () => {
    const result = lintParity(BOOK_DIR, RU_DIR, { MT_ONLY_CHAPTERS: '1,2' })
    expect(result.stdout, result.stderr).not.toContain('RU file missing')
    expect(result.stdout).toContain('OK: 2 chapter(s)')
    expect(result.status).toBe(0)
  })

  it('supports a retry after a bad mock reply', async () => {
    await clean(RU_DIR, PROMPT_LOG, join(SAMPLE_DIR, '.mt'))
    run('03-preparation.ts', { pipeline: 'fixateBase', env: { MT_ONLY_CHAPTERS: '1' } })
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: {
        MT_ONLY_CHAPTERS: '1',
        MT_MOCK_FLAKY: '1',
        MT_TRANSLATE_PROMPT_LOG: PROMPT_LOG,
      },
    })
    expect((await readdir(RU_DIR)).filter((file) => file.endsWith('.md'))).toEqual(['chapter1.md'])
    const prompts = (await readFile(PROMPT_LOG, 'utf-8')).trim().split('\n')
    expect(prompts.length).toBeGreaterThan(3)
  }, 60_000)

  it('translates the whole book in block mode within the request budget', async () => {
    await clean(RU_DIR, PROMPT_LOG, EN_DIR, join(SAMPLE_DIR, '.mt'))
    run('01-normalization.ts', { pipeline: 'extractEn', timeout: 120_000 })
    normalizeBook()
    run('03-preparation.ts', { pipeline: 'fixateBase', timeout: 120_000 })
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: {
        MT_TRANSLATE_BLOCK_LINES: '40',
        MT_TRANSLATE_SLOTS: 'glossary',
        MT_TRANSLATE_PROMPT_LOG: PROMPT_LOG,
      },
      timeout: 120_000,
    })
    const calls = (await readFile(PROMPT_LOG, 'utf-8')).trim().split('\n').filter(Boolean).length
    expect(calls).toBeLessThanOrEqual(30)
    const result = lintParity(PREPARED_DIR, RU_DIR)
    expect(result.status, result.stdout).toBe(0)
  }, 180_000)

  it('defaults the body block size to 6 and lets an explicit env override win', () => {
    expect(translateBlockLines({})).toBe(6)
    expect(translateBlockLines({ MT_TRANSLATE_BLOCK_LINES: '3' })).toBe(3)
  })

  it('uses the mt.json body settings when the env is unset', async () => {
    await clean(RU_DIR, PROMPT_LOG, join(SAMPLE_DIR, '.mt'))
    run('03-preparation.ts', { pipeline: 'fixateBase', env: { MT_ONLY_CHAPTERS: '1' } })
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: { MT_ONLY_CHAPTERS: '1' },
    })
    const runsDir = join(SAMPLE_DIR, '.mt', 'runs')
    const files = (await readdir(runsDir, { recursive: true })).filter((file) =>
      file.endsWith('.log'),
    )
    const logs = await Promise.all(files.map((file) => readFile(join(runsDir, file), 'utf-8')))
    expect(logs.join('\n').match(/\[translate\] block=6 conc=3 terms=off/g) ?? []).toHaveLength(1)
  }, 60_000)

  it('warns once when the block size exceeds the measured safe size', async () => {
    await clean(RU_DIR, PROMPT_LOG, join(SAMPLE_DIR, '.mt'))
    run('03-preparation.ts', { pipeline: 'fixateBase', env: { MT_ONLY_CHAPTERS: '1' } })
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: { MT_ONLY_CHAPTERS: '1', MT_TRANSLATE_BLOCK_LINES: '9' },
    })
    const runsDir = join(SAMPLE_DIR, '.mt', 'runs')
    const files = (await readdir(runsDir, { recursive: true })).filter((file) =>
      file.endsWith('.log'),
    )
    const logs = await Promise.all(files.map((file) => readFile(join(runsDir, file), 'utf-8')))
    expect(logs.join('\n').match(/blockLines=9/g) ?? []).toHaveLength(1)
  }, 60_000)
})
