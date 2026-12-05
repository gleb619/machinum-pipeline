import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExchange, getVariable, itemOf, toExchange, variable } from '@mt/core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LlmError } from '../src/core/llm-errors.js'
import {
  chaptersToTitleInputs,
  createChapterBodyTranslator,
  createGlossaryTitleTranslator,
  loadGlossaryOrEmpty,
  onlyChapters,
  titleOf,
  translateConcurrency,
  translateTaggedChapter,
} from '../src/normalization/translation-stage.js'
import { chapterPairsLinter } from '../src/verification/chapter-pairs-linter.js'
import { LineParityError } from '../src/verification/line-parity-linter.js'
import { chaptersDir, ctx, reply } from './chapter-stage-helpers.js'

describe('translation stage', () => {
  it('env helpers', () => {
    expect(onlyChapters({ MT_ONLY_CHAPTERS: '1, 3,x' })).toEqual(new Set([1, 3]))
    expect(onlyChapters({})).toBeUndefined()
    expect(translateConcurrency({ MT_TRANSLATE_CONCURRENCY: '3.7' })).toBe(3)
    expect(translateConcurrency({})).toBe(1)
  })

  it('titleOf takes the last heading', () => {
    expect(titleOf('---\nx: 1\n---\n# Глава 1')).toBe('Глава 1')
    expect(titleOf(' plain ')).toBe('plain')
  })

  it('chaptersToTitleInputs stashes the chapters', async () => {
    const res = await chaptersToTitleInputs.invoke(
      toExchange({
        id: 'ex-test',
        item: '' as never,
        items: ['# Chapter 1: A\nx', 'no heading'] as never,
        meta: {},
      }),
      ctx,
    )
    expect(res.items?.map((i) => i.text)).toEqual(['# Chapter 1: A', '# Untitled'])
    expect(getVariable<string[]>(res, 'chapters')).toHaveLength(2)
  })

  it('translateTaggedChapter: line by line, keeps blanks/fences, memoises, rejects bad lines', async () => {
    const calls: string[] = []
    const base = {
      glossary: { terms: [] },
      summary: '',
      titleRu: 'Глава 1',
      concurrency: 2,
      memo: new Map<string, string>(),
    }
    const src = '# Chapter 1\n\nHello there.\n```\ncode\n```\nBye now.'
    const ru = await translateTaggedChapter(src, {
      ...base,
      ask: async (_s, u) => {
        calls.push(u)
        return 'Привет'
      },
    })
    expect(ru).toBe('# Глава 1\n\nПривет\n```\ncode\n```\nПривет')
    expect(calls).toHaveLength(2)
    await translateTaggedChapter(src, { ...base, ask: async () => 'нет' })
    expect(calls).toHaveLength(2) // second run served from the memo
    await expect(
      translateTaggedChapter('Hi there.', { ...base, memo: new Map(), ask: async () => '' }),
    ).rejects.toThrow()
  })

  it('translateTaggedChapter: passes the chapter so term timelines resolve at it', async () => {
    const systems: string[] = []
    const glossary = {
      terms: [
        {
          id: 'arin',
          term: 'Arin',
          type: 'character' as const,
          count: 2,
          firstChapter: 1,
          ru: 'Арин',
          aliases: [],
          ruTimeline: [{ chapter: 2, value: 'Арина' }],
        },
      ],
    }
    const src = '# Chapter 2\n\n<term id="arin">Arin</term> left.'
    await translateTaggedChapter(src, {
      glossary,
      summary: '',
      chapter: 1,
      titleRu: 'Глава 2',
      concurrency: 1,
      ask: async (s) => {
        systems.push(s)
        return 'Ушёл'
      },
    })
    expect(systems.some((s) => s.includes('Arin = Арин'))).toBe(true)
    expect(systems.some((s) => s.includes('Arin = Арина'))).toBe(false)
    await translateTaggedChapter(src, {
      glossary,
      summary: '',
      chapter: 2,
      titleRu: 'Глава 2',
      concurrency: 1,
      ask: async (s) => {
        systems.push(s)
        return 'Ушёл'
      },
    })
    expect(systems.some((s) => s.includes('Arin = Арина'))).toBe(true)
  })

  it('body translator + title translator + pairs linter work together', async () => {
    const dir = chaptersDir()
    const call = reply('Привет')
    const title = createGlossaryTitleTranslator({
      call: reply('Глава 1: Начало'),
      chaptersDir: dir,
    })
    const t = await title.invoke(
      toExchange({
        id: 'ex-test',
        item: { text: '# Chapter 1: Start', targetLang: 'ru' },
        meta: {},
      }),
      ctx,
    )
    expect(itemOf(t).translatedText).toBe('Глава 1: Начало')

    const body = createChapterBodyTranslator({ call, chaptersDir: dir, log: false })
    const res = await body.invoke(
      {
        ...createExchange(
          { text: '# Глава 1: Начало' },
          { variables: [variable('chapters', ['# Chapter 1: Start\n\nHello there.'])] },
        ),
        items: [{ text: '# Глава 1: Начало' }],
      },
      ctx,
    )
    expect(getVariable(res, 'chapterNums')).toEqual([1])
    expect(res.items?.[0]?.ru).toBe('# Глава 1: Начало\n\nПривет')
    const linted = await chapterPairsLinter.invoke(res as never, ctx)
    expect(getVariable(linted, 'parityByChapter')).toEqual({ '1': { errors: 0, warnings: 0 } })
  })

  it('names the failing chapter in the parity error', async () => {
    const pairs = [
      { en: '# Chapter 1\nОн вошёл.', ru: '# Глава 1\nОн вошёл.' },
      {
        en: '# Chapter 2\nHe walked into the hall.',
        ru: '# Chapter 2\nHe walked into the hall.',
      },
    ]
    const env = {
      id: 'ex-test',
      variables: [variable('chapterNums', [1, 2])],
      item: pairs[0],
      items: pairs,
      meta: {},
    }
    const err = (await chapterPairsLinter
      .invoke(env as never, ctx)
      .catch((e) => e)) as LineParityError
    expect(err).toBeInstanceOf(LineParityError)
    expect(err.where).toBe('chapter 2')
    expect(err.message).toContain('chapter 2')
    expect(err.report.issues).toContainEqual(expect.objectContaining({ code: 'low-cyrillic' }))
  })

  it('rejects a reply truncated at maxTokens so the engine retries', async () => {
    const dir = chaptersDir()
    const call = async () => ({
      content: '# Глава 1\n\nОборванная стр',
      model: 'm',
      tokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      finishReason: 'length',
    })
    const body = createChapterBodyTranslator({ call, chaptersDir: dir, log: false })
    const env = {
      ...createExchange(
        { text: '# Глава 1' },
        { variables: [variable('chapters', ['# Chapter 1\n\nA long enough line.'])] },
      ),
      items: [{ text: '# Глава 1' }],
    }
    await expect(body.invoke(env, ctx)).rejects.toBeInstanceOf(LlmError)
    await expect(body.invoke(env, ctx)).rejects.toMatchObject({ retryable: true })
  })

  it('loads an empty glossary only when the file is absent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mt-glossary-'))
    expect(await loadGlossaryOrEmpty(dir)).toEqual({ terms: [] })
  })

  it('throws on a malformed glossary instead of silently translating without terms', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mt-glossary-'))
    writeFileSync(join(dir, 'glossary.json'), '{ not json')
    await expect(loadGlossaryOrEmpty(dir)).rejects.toThrow(/glossary\.json/)
  })

  describe('MT_TRANSLATE_TERMS switch', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('the glossary title translator follows the env', async () => {
      const systems: string[] = []
      const title = createGlossaryTitleTranslator({
        chaptersDir: chaptersDir(),
        call: async (req) => {
          systems.push(req.systemPrompt ?? '')
          return {
            content: 'Глава 1: Начало',
            model: 'm',
            tokens: 0,
            promptTokens: 0,
            completionTokens: 0,
          }
        },
      })
      const input = toExchange({
        id: 'ex-test',
        item: { text: '# Chapter 1: Start', targetLang: 'ru' },
        meta: {},
      })

      vi.stubEnv('MT_TRANSLATE_TERMS', 'off')
      await title.invoke(input, ctx)
      expect(systems[0]).not.toContain('<terms>')

      vi.stubEnv('MT_TRANSLATE_TERMS', undefined)
      await title.invoke(input, ctx)
      expect(systems[1]).toContain('<terms>')
    })
  })
})
