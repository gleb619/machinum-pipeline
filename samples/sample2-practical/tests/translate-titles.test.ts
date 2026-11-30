import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CHAPTERS, SAMPLE_DIR, clean, normalizeBook, run } from './helpers.js'

const EN_DIR = join(CHAPTERS, 'en')
const RU_DIR = join(CHAPTERS, 'ru')
const TITLES = join(CHAPTERS, 'titles.json')
const PREPARED_DIR = join(CHAPTERS, 'prepared')
let hasFailure = false

beforeAll(async () => {
  await clean(EN_DIR, RU_DIR, PREPARED_DIR, TITLES, join(SAMPLE_DIR, '.mt'))
  const scoped = { MT_ONLY_CHAPTERS: '1,2' }
  run('01-normalization.ts', { pipeline: 'extractEn', env: scoped })
  // Preparation reads `@normalized` only, so phase 01 has to have produced it.
  normalizeBook(scoped)
  run('03-preparation.ts', { pipeline: 'fixateBase', env: scoped })
  run('04-translation.ts', { pipeline: 'translateChunks', env: scoped })
  run('04-translation.ts', { pipeline: 'translateTitles', env: scoped })
}, 120_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (!hasFailure) await clean(EN_DIR, RU_DIR, PREPARED_DIR, TITLES)
})

describe('translate-titles', () => {
  it('pastes the translated RU titles into the ru chapter docs', async () => {
    const chapter1 = await readFile(join(RU_DIR, 'chapter1.md'), 'utf-8')
    const chapter2 = await readFile(join(RU_DIR, 'chapter2.md'), 'utf-8')
    expect(chapter1).toMatch(/^# слово 1: слово слово$/m)
    expect(chapter2).toMatch(/^# слово 2: слово$/m)
    expect(chapter1).not.toContain('# Chapter 1: The Donation')
  })

  it('writes no titles.json', async () => {
    await expect(readFile(TITLES, 'utf-8')).rejects.toThrow()
  })

  it('keeps the pasted title when the titles pipe reruns (idempotent)', async () => {
    run('04-translation.ts', { pipeline: 'translateTitles', env: { MT_ONLY_CHAPTERS: '1,2' } })
    const chapter1 = await readFile(join(RU_DIR, 'chapter1.md'), 'utf-8')
    expect(chapter1.split('\n')[0]).toBe('# слово 1: слово слово')
  })
})
