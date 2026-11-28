import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createExchange, getVariable, variable } from '@mt/core'
import type { Exchange, MdOutputEntry } from '@mt/core'
import { describe, expect, it } from 'vitest'

import { readChapterDoc, writeChapterDoc } from '../src/modification/chapter-doc.js'
import { createTranslateOutputs } from '../src/modification/translate-outputs.js'
import { parseReportedTerms } from '../src/normalization/translation-prompt.js'
import { createChapterBodyTranslator } from '../src/normalization/translation-stage.js'
import { chaptersDir, ctx, reply } from './chapter-stage-helpers.js'

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/chapter-terms')
const read = (name: string): string => readFileSync(join(fixtures, name), 'utf-8')

/** The report of `reply.md`: a character, a place the model could not translate, an item. */
const report = [
  { term: 'Vael', ru: 'Ваэль', type: 'character' },
  { term: 'Ashford', ru: null, type: 'place' },
  { term: 'nightsteel', ru: 'Носталь', type: 'item' },
]

const intents = (ex: Exchange<unknown>) => getVariable<MdOutputEntry[]>(ex, 'mdOutputs') ?? []

describe('chapter terms fixture', () => {
  it('parses the golden reply into the golden report', () => {
    expect(parseReportedTerms(read('reply.md'))).toEqual(report)
  })

  it('reads the report of a chapter doc from its frontmatter', () => {
    const doc = readChapterDoc(read('chapter.md'))
    expect(doc.number).toBe(1)
    expect(doc.meta?.terms).toBeUndefined()
    expect(doc.chapter.terms).toEqual(report)
    expect(doc.chapter.body().terms()).toEqual(report)
    expect(doc.chapter.content).toBe('Ваэль вошёл в зал.')
  })

  it('writes the golden doc back byte for byte', async () => {
    const golden = read('chapter.md')
    expect(await writeChapterDoc(readChapterDoc(golden))).toBe(golden)
  })

  it('emits nothing for a chapter without a report', async () => {
    const doc = readChapterDoc('# Глава 1\n\nТело.')
    expect(doc.chapter.terms).toEqual([])
    expect(await writeChapterDoc(doc)).toBe('# Глава 1\n\nТело.\n')
  })
})

describe('chapter terms end to end', () => {
  it('travels from the model reply through the pairs into the ru chapter doc', async () => {
    const dir = chaptersDir()
    const body = createChapterBodyTranslator({
      call: reply(read('reply.md')),
      chaptersDir: dir,
      log: false,
    })
    const translated = await body.invoke(
      {
        ...createExchange(
          { text: '# Глава 1: Начало' },
          { variables: [variable('chapters', ['# Chapter 1: Start\n\nHello there.'])] },
        ),
        items: [{ text: '# Глава 1: Начало' }],
      },
      ctx,
    )

    const pair = translated.items?.[0]
    expect(pair?.ru).toBe('# Глава 1: Начало\n\nВаэль вошёл в зал.')
    expect(pair?.terms).toEqual(report)

    const outputs = await createTranslateOutputs({
      chaptersDir: dir,
      titles: false,
      log: false,
    }).invoke(translated as never, ctx)
    const chapter = intents(outputs)[0]
    expect(chapter).toMatchObject({ subdir: 'ru', filename: 'chapter1.md' })
    // Same frontmatter as the golden doc: translate-outputs writes no `number` and, having no
    // ChapterDoc to serialize, no trailing newline.
    expect(chapter?.content).toBe(read('chapter.md').replace('number: 1\n', '').replace(/\n$/, ''))

    // The doc that lands on disk carries the report as metadata, never as text.
    const round = readChapterDoc(chapter?.content ?? '')
    expect(round.chapter.terms).toEqual(report)
    expect(round.chapter.content).toBe('Ваэль вошёл в зал.')
  })
})
