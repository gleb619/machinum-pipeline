import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_MIN_CHAPTER_CHARS } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MIN_CHAPTER_CHARS_ENV, MIN_CHAPTER_CHARS_SETTING, minChapterChars } from '../lib/config.js'
import { writeFileAt } from './helpers.js'

/**
 * Resolution chain of the filtering threshold: env `MT_MIN_CHAPTER_CHARS` → mt.json
 * `filter.minChapterChars` → core default. The fixture repoints `MT_PROJECT_ROOT` at a temp
 * mt.json so the settings branch is exercised without touching the sample's own config.
 */

let root = ''
let savedProjectRoot: string | undefined

async function writeSettings(settings: Record<string, unknown>): Promise<void> {
  await writeFileAt(join(root, 'mt.json'), `${JSON.stringify({ settings }, null, 2)}\n`)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mt-min-chars-'))
  savedProjectRoot = process.env.MT_PROJECT_ROOT
  process.env.MT_PROJECT_ROOT = root
  Reflect.deleteProperty(process.env, MIN_CHAPTER_CHARS_ENV)
})

afterEach(async () => {
  if (savedProjectRoot === undefined) Reflect.deleteProperty(process.env, 'MT_PROJECT_ROOT')
  else process.env.MT_PROJECT_ROOT = savedProjectRoot
  Reflect.deleteProperty(process.env, MIN_CHAPTER_CHARS_ENV)
  await rm(root, { recursive: true, force: true })
})

describe('minChapterChars', () => {
  it('falls back to the core default when neither env nor settings set it', async () => {
    await writeSettings({})
    expect(minChapterChars()).toBe(DEFAULT_MIN_CHAPTER_CHARS)
  })

  it('reads the threshold from the mt.json settings table', async () => {
    await writeSettings({ [MIN_CHAPTER_CHARS_SETTING]: 500 })
    expect(minChapterChars()).toBe(500)
  })

  it('lets the env var win over the settings table', async () => {
    await writeSettings({ [MIN_CHAPTER_CHARS_SETTING]: 500 })
    process.env[MIN_CHAPTER_CHARS_ENV] = '750'
    expect(minChapterChars()).toBe(750)
  })

  it('ignores a blank env value and falls through to the settings table', async () => {
    await writeSettings({ [MIN_CHAPTER_CHARS_SETTING]: 500 })
    process.env[MIN_CHAPTER_CHARS_ENV] = '  '
    expect(minChapterChars()).toBe(500)
  })

  it.each(['abc', '0', '-5', '2.5'])('throws on an invalid env value %j', async (value) => {
    await writeSettings({})
    process.env[MIN_CHAPTER_CHARS_ENV] = value
    expect(() => minChapterChars()).toThrow(/MT_MIN_CHAPTER_CHARS/)
  })

  it.each(['abc', 0, -5, 2.5])('throws on an invalid setting value %j', async (value) => {
    await writeSettings({ [MIN_CHAPTER_CHARS_SETTING]: value })
    expect(() => minChapterChars()).toThrow(/filter\.minChapterChars/)
  })
})
