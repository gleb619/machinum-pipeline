import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { clean, normalizeBook, privateSampleRoot, run } from './helpers.js'

/**
 * T560: `llm.cache: true` turned a second `translateChunks` run into a silent no-op (zero
 * provider calls), so the chapters stage could not be measured again. `MT_FORCE_CHAPTERS=1`
 * clears the response cache for the run. The sample mock honours the same cache, so this
 * offline test sees exactly the real backend's behaviour.
 */
let root: string
let callsAfterFirst = 0
let callsAfterSecond = 0
let callsAfterForced = 0
let secondOutput = ''
let forcedOutput = ''

const PROMPT_LOG = '.mt-translate-prompts.jsonl'

function countPrompts(text: string): number {
  return text.trim().split('\n').filter(Boolean).length
}

beforeAll(async () => {
  root = await privateSampleRoot('force-chapters')
  const chapters = join(root, 'chapters')
  const promptLog = join(root, PROMPT_LOG)
  const scoped = { MT_ONLY_CHAPTERS: '1' }
  const translate = (env: Record<string, string>): string =>
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env: { ...scoped, MT_TRANSLATE_PROMPT_LOG: promptLog, ...env },
      cwd: root,
      timeout: 120_000,
    })

  await clean(join(chapters, 'ru'), join(chapters, 'prepared'), promptLog, join(root, '.mt'))
  normalizeBook(scoped, root)
  for (const pipeline of ['summary', 'glossary', 'seedPrepared', 'fixate']) {
    run('03-preparation.ts', { pipeline, env: scoped, cwd: root, timeout: 120_000 })
  }

  translate({})
  callsAfterFirst = countPrompts(await readFile(promptLog, 'utf-8'))

  secondOutput = translate({})
  callsAfterSecond = countPrompts(await readFile(promptLog, 'utf-8'))

  forcedOutput = translate({ MT_FORCE_CHAPTERS: '1' })
  callsAfterForced = countPrompts(await readFile(promptLog, 'utf-8'))
}, 180_000)

afterAll(async () => {
  await clean(root)
})

describe('force-chapters', () => {
  it('serves an unchanged rerun from the LLM cache with zero provider calls', () => {
    expect(callsAfterFirst).toBeGreaterThan(0)
    expect(callsAfterSecond).toBe(callsAfterFirst)
    expect(secondOutput).toContain('LLM response cache on')
  })

  it('clears the cache and re-sends every prompt when MT_FORCE_CHAPTERS=1', () => {
    expect(callsAfterForced).toBeGreaterThan(callsAfterSecond)
    expect(forcedOutput).toContain('MT_FORCE_CHAPTERS=1')
  })
})
