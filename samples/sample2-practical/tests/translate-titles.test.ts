import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { clean, normalizeBook, privateSampleRoot, run } from './helpers.js'

let root: string
let ruDir: string
let titles: string
let preparedDir: string
let hasFailure = false

beforeAll(async () => {
  root = await privateSampleRoot('translate-titles')
  const chapters = join(root, 'chapters')
  ruDir = join(chapters, 'ru')
  titles = join(chapters, 'titles.json')
  preparedDir = join(chapters, 'prepared')

  await clean(ruDir, preparedDir, titles, join(root, '.mt'))
  const scoped = { MT_ONLY_CHAPTERS: '1,2' }
  // Preparation and the title pipe read `@normalized` only, so phase 01 has to have produced it.
  normalizeBook(scoped, root)
  run('03-preparation.ts', { pipeline: 'seedPrepared', env: scoped, cwd: root })
  run('03-preparation.ts', { pipeline: 'fixate', env: scoped, cwd: root })
  run('04-translation.ts', { pipeline: 'translateChunks', env: scoped, cwd: root })
  run('04-translation.ts', { pipeline: 'translateTitles', env: scoped, cwd: root })
}, 120_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (!hasFailure) await clean(root)
})

describe('translate-titles', () => {
  it('pastes the translated RU titles into the ru chapter docs', async () => {
    const chapter1 = await readFile(join(ruDir, 'chapter1.md'), 'utf-8')
    const chapter2 = await readFile(join(ruDir, 'chapter2.md'), 'utf-8')
    expect(chapter1).toMatch(/^# слово 1: слово слово$/m)
    expect(chapter2).toMatch(/^# слово 2: слово$/m)
    expect(chapter1).not.toContain('# Chapter 1: The Donation')
  })

  it('writes no titles.json', async () => {
    await expect(readFile(titles, 'utf-8')).rejects.toThrow()
  })

  it('keeps the pasted title when the titles pipe reruns (idempotent)', async () => {
    run('04-translation.ts', {
      pipeline: 'translateTitles',
      env: { MT_ONLY_CHAPTERS: '1,2' },
      cwd: root,
    })
    const chapter1 = await readFile(join(ruDir, 'chapter1.md'), 'utf-8')
    expect(chapter1.split('\n')[0]).toBe('# слово 1: слово слово')
  })
})
