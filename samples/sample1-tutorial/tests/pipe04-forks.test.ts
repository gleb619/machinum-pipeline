import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CHAPTERS, SAMPLE_DIR, clean, logs, run, writeJsonl } from './helpers.js'

const OUTPUT_DIR = join(CHAPTERS, 'chapter-views')
const INPUT = join(SAMPLE_DIR, 'input', 'entities.jsonl')

const RECORDS = [
  '---\nnumber: 1\nseries: demo-serial\nreviewer: alice\n---\n\n# Chapter One\n\nThe first line has words.\nSecond line follows here.\n\nA short paragraph ends.',
  '---\nnumber: 2\nseries: demo-serial\nreviewer: bob\n---\n\n# Chapter Two\n\nThird chapter starts now.\n\nFinal line closes the book.',
]

let hasFailure = false
let viewFiles: string[] = []
let countsOne = ''
let countsTwo = ''
let reorderedOne = ''
let commasOne = ''
let eventsStdout = ''

const viewFile = (chapter: number, view: string) => join(OUTPUT_DIR, `chapter${chapter}-${view}.md`)
const readView = (chapter: number, view: string) => readFile(viewFile(chapter, view), 'utf-8')

beforeAll(async () => {
  await clean(OUTPUT_DIR, INPUT, join(SAMPLE_DIR, '.mt'))
  await writeJsonl(INPUT, RECORDS)
  // One shared pipeline run for every assertion below; re-running per `it` made the
  // file flake with ETIMEDOUT when the machine was under parallel test/build load.
  run('pipe04-forks.ts', { timeout: 60_000 })
  viewFiles = (await readdir(OUTPUT_DIR)).sort()
  const views = await Promise.all([
    readView(1, 'counts'),
    readView(2, 'counts'),
    readView(1, 'reordered'),
    readView(1, 'commas'),
  ])
  countsOne = views[0] ?? ''
  countsTwo = views[1] ?? ''
  reorderedOne = views[2] ?? ''
  commasOne = views[3] ?? ''
  // The event-bus lesson is a separate named export, so it needs its own process.
  eventsStdout = run('pipe04-forks.ts', { pipeline: 'eventsSuite', timeout: 60_000 })
}, 120_000)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (!hasFailure) await clean(OUTPUT_DIR, INPUT)
})

describe('pipe04 parallel forks', () => {
  it('routes every branch view to its own file named from meta.chapter', () => {
    expect(viewFiles).toEqual([
      'chapter1-commas.md',
      'chapter1-counts.md',
      'chapter1-reordered.md',
      'chapter2-commas.md',
      'chapter2-counts.md',
      'chapter2-reordered.md',
    ])
  })

  it('writes counts, reordered lines and comma-replaced dots', () => {
    expect(countsOne).toContain('# Chapter One')
    expect(countsOne).toContain('2 paragraphs · 3 lines · 13 words')
    expect(countsTwo).toContain('2 paragraphs · 2 lines · 9 words')
  })

  it('reads frontmatter number/series and keeps the custom reviewer key', () => {
    expect(countsOne).toContain('number: 1 · series: demo-serial · reviewer: alice')
    expect(countsTwo).toContain('number: 2 · series: demo-serial · reviewer: bob')
  })

  it('reorders each paragraph alphabetically and records lineOrder metadata', () => {
    expect(reorderedOne).toContain('lineOrder: alphabetical')
    expect(reorderedOne).toContain('- Second line follows here.\n- The first line has words.')
    expect(reorderedOne).toContain('- A short paragraph ends.')
  })

  it('replaces every dot in the chapter body with a comma and records dotsReplaced', () => {
    expect(commasOne).toContain('dotsReplaced: 3')
    expect(commasOne).toContain('The first line has words,\nSecond line follows here,')
    expect(commasOne).toContain('A short paragraph ends,')
    const body = commasOne.replace(/^[\s\S]*?dotsReplaced: \d+\s*/, '')
    expect(body).not.toContain('.')
  })

  it('publishes chapters on the bus and logs them from a subscriber', () => {
    const ready = logs(eventsStdout).filter((entry) => entry.title !== undefined)
    expect(ready).toHaveLength(RECORDS.length)
    expect(ready[0]?.chapter).toBe(1)
    expect(ready[0]?.title).toBe('Chapter One')
    expect(ready[1]?.chapter).toBe(2)
    expect(ready[1]?.title).toBe('Chapter Two')
  })
})
