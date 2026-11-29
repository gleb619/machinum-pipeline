import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createExchange, getVariable, itemOf, variable } from '@mt/core'
import type { Exchange, MdOutputEntry } from '@mt/core'
import { describe, expect, it } from 'vitest'

import { createAnalyzeOutputs } from '../src/modification/analyze-outputs.js'
import { createTranslateOutputs } from '../src/modification/translate-outputs.js'
import {
  chapterRecordMapper,
  lineTextToMarkdown,
  toChapterRecord,
  unwrapMarkdownText,
} from '../src/normalization/chapter-record.js'
import { readGlossaryFile } from '../src/normalization/glossary-extractor.js'
import { createLlmSummaryWithFallback } from '../src/normalization/llm-summary.js'
import { createLlmTypoFix } from '../src/normalization/llm-typo-fix.js'
import { chaptersDir, ctx, reply } from './chapter-stage-helpers.js'

describe('chapter record tools', () => {
  it('toChapterRecord reads the number from the title, else the key', () => {
    expect(toChapterRecord({ key: 'k', value: 'Chapter 7: Hi\nbody' })).toEqual({
      title: 'Chapter 7: Hi',
      body: 'body',
      chapterNum: 7,
    })
    expect(toChapterRecord({ key: 'x/chapter-3', value: 'Prologue\nb' }).chapterNum).toBe(3)
    expect(() => toChapterRecord({ key: 'x', value: 'Prologue' })).toThrow(/chapter number/)
  })

  it('maps -> markdown -> unwrap', async () => {
    const mapped = await chapterRecordMapper.invoke(
      createExchange(
        { key: 'k', value: 'Chapter 2: A\nl1\n\nl2' },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    expect(mapped.meta.chapterNum).toBe(2)
    const md = await lineTextToMarkdown.invoke(mapped, ctx)
    expect(itemOf(md).text).toBe('# Chapter 2: A\n\nl1\n\nl2\n')
    const un = await unwrapMarkdownText.invoke(
      createExchange({ text: '\\[sys\\]' } as never, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(itemOf(un)).toBe('[sys]')
  })
})

describe('llm typo fix / summary', () => {
  it('keeps the original when the line count changes; pass-through when disabled', async () => {
    const bad = createLlmTypoFix({ call: reply('a\nb') })
    expect(
      itemOf(
        await bad.invoke(createExchange('x', { id: 'ex-test', meta: {}, variables: [] }), ctx),
      ),
    ).toBe('x')
    const good = createLlmTypoFix({ call: reply(' fixed ') })
    const out = await good.invoke(
      createExchange('x', { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(itemOf(out)).toBe('fixed')
    expect(getVariable(out, 'llmFixed')).toBe(true)
    const off = createLlmTypoFix({ call: reply('never'), enabled: false })
    expect(
      itemOf(
        await off.invoke(createExchange('x', { id: 'ex-test', meta: {}, variables: [] }), ctx),
      ),
    ).toBe('x')
  })

  it('summary tool passes through when disabled', async () => {
    const off = createLlmSummaryWithFallback({ call: reply('never'), enabled: false })
    const env = createExchange('x', { variables: [variable('summary', 'h')] })
    expect(await off.invoke(env, ctx)).toBe(env)
  })
})

describe('analyze / translate outputs', () => {
  const intents = (ex: Exchange<unknown>) => getVariable<MdOutputEntry[]>(ex, 'mdOutputs') ?? []

  it('analyze outputs: summary + tagged per chapter and the glossary', async () => {
    const tool = createAnalyzeOutputs({ log: false })
    const res = await tool.invoke(
      {
        ...createExchange('', {
          variables: [
            variable('summaryByItem', ['S1']),
            variable('taggedItems', ['# Chapter 1: A\n\nTAG']),
            variable('glossaryJson', '{}'),
          ],
        }),
        items: ['# Chapter 1: A\n\nHe ran.'],
      },
      ctx,
    )
    const out = intents(res)
    expect(out.map((o) => `${o.subdir}/${o.filename}`)).toEqual([
      'schema/chapter1.summary.md',
      'en-tagged/chapter1.md',
      '/glossary.json',
    ])
    expect(out[0]?.content).toContain('## Summary\n\nS1')
    expect(out[1]?.content).toContain('TAG')
  })

  it('translate outputs: ru chapters + merged titles.json', async () => {
    const dir = chaptersDir()
    writeFileSync(join(dir, 'titles.json'), JSON.stringify({ '9': { en: 'Old', ru: 'Старый' } }))
    const tool = createTranslateOutputs({ chaptersDir: dir, log: false })
    const res = await tool.invoke(
      {
        ...createExchange(
          { en: '# Chapter 1: A', ru: '# Глава 1: А' },
          { variables: [variable('chapterNums', [1]), variable('titlesRu', ['Глава 1: А'])] },
        ),
        items: [{ en: '# Chapter 1: A', ru: '# Глава 1: А' }],
      },
      ctx,
    )
    const out = intents(res)
    expect(out[0]).toMatchObject({ subdir: 'ru', filename: 'chapter1.md' })
    const titles = JSON.parse(out[1]?.content ?? '{}')
    expect(titles['9'].ru).toBe('Старый')
    expect(titles['1']).toEqual({ en: 'Chapter 1: A', ru: 'Глава 1: А' })
  })

  it('joins the parts of one chapter with partSeparator', async () => {
    const dir = chaptersDir()
    const tool = createTranslateOutputs({
      chaptersDir: dir,
      titles: false,
      partSeparator: '\n\n',
      log: false,
    })
    const res = await tool.invoke(
      {
        ...createExchange(
          { en: '# Chapter 1: A', ru: '# Глава 1: А' },
          { variables: [variable('chapterNums', [1, 1]), variable('titlesRu', ['А', ''])] },
        ),
        items: [
          { en: '# Chapter 1: A', ru: '# Глава 1: А' },
          { en: 'Body.', ru: 'Тело.' },
        ],
      },
      ctx,
    )
    const out = intents(res)
    expect(out[0]).toMatchObject({ subdir: 'ru', filename: 'chapter1.md' })
    expect(out[0]?.content).toBe('# Глава 1: А\n\nТело.')
  })
})

describe('readGlossaryFile', () => {
  it('undefined for missing / malformed files', async () => {
    const dir = chaptersDir()
    expect(await readGlossaryFile(join(dir, 'glossary.json'))).toEqual({ terms: [] })
    expect(await readGlossaryFile(join(dir, 'nope.json'))).toBeUndefined()
  })
})
