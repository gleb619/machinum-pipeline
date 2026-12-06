import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ToolContext, createExchange, itemOf, variable } from '@mt/core'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SchemaDocLlmCall } from '../normalization/schema/llm.js'
import { createBatchTitleTranslator } from './batch-title-translator.js'

interface TitleInput {
  text: string
  targetLang: string
  sourceLang?: string
}

interface LogCapture {
  infos: string[]
  warns: string[]
}

function captureCtx(capture: LogCapture): ToolContext {
  return {
    run: {
      logger: {
        debug: () => {},
        info: (message: string) => capture.infos.push(message),
        warn: (message: string) => capture.warns.push(message),
        error: () => {},
      },
    },
  } as unknown as ToolContext
}

const ctx = {} as ToolContext

function configCtx(
  settings: Record<string, unknown> = {},
  env: Record<string, string> = {},
): ToolContext {
  const noop = () => {}
  return {
    run: {
      global: {
        settings,
        env: { MT_TRANSLATE_TITLE_MAX_TOKENS: '', ...env },
      },
      logger: { debug: noop, info: noop, warn: noop, error: noop },
    },
  } as unknown as ToolContext
}

let chaptersDir: string
const extraDirs: string[] = []
beforeAll(() => {
  chaptersDir = mkdtempSync(join(tmpdir(), 'mt-tools-titles-'))
})
afterAll(() => {
  rmSync(chaptersDir, { recursive: true, force: true })
  for (const dir of extraDirs) rmSync(dir, { recursive: true, force: true })
})

function titlesDir(titles?: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-tools-titles-'))
  extraDirs.push(dir)
  if (titles !== undefined) {
    writeFileSync(
      join(dir, 'titles.json'),
      typeof titles === 'string' ? titles : `${JSON.stringify(titles, null, 2)}\n`,
    )
  }
  return dir
}

function xmlReply(ids: number[], lines: string[]): string {
  return ids
    .map((id, i) => `<result><id>${id}</id><translated>${lines[i] ?? ''}</translated></result>`)
    .join('\n')
}

function stubCall(content: string): SchemaDocLlmCall {
  return async () => ({
    content,
    model: 'stub',
    tokens: 10,
    promptTokens: 8,
    completionTokens: 2,
    finishReason: 'stop',
  })
}

function capturingCall(content: string): {
  call: SchemaDocLlmCall
  budgets: (number | undefined)[]
} {
  const budgets: (number | undefined)[] = []
  return {
    budgets,
    call: async (req) => {
      budgets.push(req.maxTokens)
      return {
        content,
        model: 'stub',
        tokens: 10,
        promptTokens: 8,
        completionTokens: 2,
        finishReason: 'stop',
      }
    },
  }
}

describe('createBatchTitleTranslator', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('honours MT_TRANSLATE_TERMS in the batch prompt', async () => {
    const systems: string[] = []
    const tool = createBatchTitleTranslator({
      chaptersDir,
      call: async (req) => {
        systems.push(req.systemPrompt ?? '')
        return {
          content: xmlReply([1], ['Глава 1: Дорога']),
          model: 'stub',
          tokens: 10,
          promptTokens: 8,
          completionTokens: 2,
          finishReason: 'stop',
        }
      },
    })
    const input = { text: '# Chapter 1: The Road', targetLang: 'ru' }

    vi.stubEnv('MT_TRANSLATE_TERMS', 'off')
    await tool.invoke(createExchange(input), ctx)
    expect(systems[0]).not.toContain('<terms>')

    vi.stubEnv('MT_TRANSLATE_TERMS', undefined)
    await tool.invoke(createExchange(input), ctx)
    expect(systems[1]).toContain('<terms>')
  })

  it('translates a title batch in one XML request and preserves member order', async () => {
    const tool = createBatchTitleTranslator({
      chaptersDir,
      call: stubCall(xmlReply([1, 2], ['Глава 1: Дорога', 'Глава 2: Тьма'])),
    })
    const input = [
      { text: '# Chapter 1: The Road', targetLang: 'ru' },
      { text: '# Chapter 2: Dark', targetLang: 'ru' },
    ]
    const out = await tool.invoke(
      createExchange<TitleInput>(input[0] as TitleInput, { items: input }),
      ctx,
    )
    expect(itemOf(out)).toEqual([{ text: '# Глава 1: Дорога' }, { text: '# Глава 2: Тьма' }])
  })

  it('wraps a single title back into one item', async () => {
    const tool = createBatchTitleTranslator({
      chaptersDir,
      call: stubCall(xmlReply([1], ['Глава 1: Дорога'])),
    })
    const out = await tool.invoke(
      createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
      ctx,
    )
    expect(itemOf(out)).toEqual({ text: '# Глава 1: Дорога' })
  })

  it('rejects a reply with the wrong line count as retryable', async () => {
    const tool = createBatchTitleTranslator({
      chaptersDir,
      call: stubCall(xmlReply([1], ['Глава 1: Дорога'])),
    })
    const input = [
      { text: '# Chapter 1: The Road', targetLang: 'ru' },
      { text: '# Chapter 2: Dark', targetLang: 'ru' },
    ]
    await expect(
      tool.invoke(createExchange<TitleInput>(input[0] as TitleInput, { items: input }), ctx),
    ).rejects.toMatchObject({
      message: expect.stringContaining('returned 1 line(s) for 2'),
      retryable: true,
    })
  })

  it('reuses every title from titles.json without calling the LLM', async () => {
    const dir = titlesDir({
      '1': { en: 'Chapter 1: The Road', ru: 'Глава 1: Дорога' },
      '2': { en: 'Chapter 2: Dark', ru: 'Глава 2: Тьма' },
    })
    let calls = 0
    const tool = createBatchTitleTranslator({
      chaptersDir: dir,
      call: async () => {
        calls += 1
        throw new Error('LLM must not be called when every title is reused')
      },
    })
    const captures: LogCapture = { infos: [], warns: [] }
    const input = [
      { text: '# Chapter 1: The Road', targetLang: 'ru' },
      { text: '# Chapter 2: Dark', targetLang: 'ru' },
    ]
    const out = await tool.invoke(
      createExchange<TitleInput>(input[0] as TitleInput, { items: input }),
      captureCtx(captures),
    )
    expect(calls).toBe(0)
    expect(itemOf(out)).toEqual([{ text: '# Глава 1: Дорога' }, { text: '# Глава 2: Тьма' }])
    expect(captures.infos).toContain('[titles] reused 2/2 from titles.json')
  })

  it('sends only the missing titles and merges them back in order', async () => {
    const dir = titlesDir({
      '1': { en: 'Chapter 1: The Road', ru: 'Глава 1: Дорога' },
    })
    const requests: string[] = []
    const tool = createBatchTitleTranslator({
      chaptersDir: dir,
      call: async (req) => {
        requests.push(req.messages[0]?.content ?? '')
        return {
          content: xmlReply([1], ['Глава 2: Тьма']),
          model: 'stub',
          tokens: 10,
          promptTokens: 8,
          completionTokens: 2,
          finishReason: 'stop',
        }
      },
    })
    const input = [
      { text: '# Chapter 1: The Road', targetLang: 'ru' },
      { text: '# Chapter 2: Dark', targetLang: 'ru' },
    ]
    const out = await tool.invoke(
      createExchange<TitleInput>(input[0] as TitleInput, { items: input }),
      captureCtx({ infos: [], warns: [] }),
    )
    expect(requests).toHaveLength(1)
    expect(requests[0]).toContain('Chapter 2: Dark')
    expect(requests[0]).not.toContain('Chapter 1')
    expect(itemOf(out)).toEqual([{ text: '# Глава 1: Дорога' }, { text: '# Глава 2: Тьма' }])
  })

  it('retranslates a title whose EN heading changed', async () => {
    const dir = titlesDir({
      '1': { en: 'Chapter 1: The Old Road', ru: 'Глава 1: Старая дорога' },
    })
    let calls = 0
    const tool = createBatchTitleTranslator({
      chaptersDir: dir,
      call: async () => {
        calls += 1
        return {
          content: xmlReply([1], ['Глава 1: Дорога']),
          model: 'stub',
          tokens: 10,
          promptTokens: 8,
          completionTokens: 2,
          finishReason: 'stop',
        }
      },
    })
    const out = await tool.invoke(
      createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
      ctx,
    )
    expect(calls).toBe(1)
    expect(itemOf(out)).toEqual({ text: '# Глава 1: Дорога' })
  })

  it('warns once and translates everything when titles.json is malformed', async () => {
    const dir = titlesDir('{not json')
    let calls = 0
    const tool = createBatchTitleTranslator({
      chaptersDir: dir,
      call: async () => {
        calls += 1
        return {
          content: xmlReply([1], ['Глава 1: Дорога']),
          model: 'stub',
          tokens: 10,
          promptTokens: 8,
          completionTokens: 2,
          finishReason: 'stop',
        }
      },
    })
    const captures: LogCapture = { infos: [], warns: [] }
    const out = await tool.invoke(
      createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
      captureCtx(captures),
    )
    expect(calls).toBe(1)
    expect(captures.warns).toHaveLength(1)
    expect(captures.warns[0]).toContain('[titles]')
    expect(itemOf(out)).toEqual({ text: '# Глава 1: Дорога' })
  })

  it('defaults the batch budget to 4096', async () => {
    const { call, budgets } = capturingCall(xmlReply([1], ['Глава 1: Дорога']))
    const tool = createBatchTitleTranslator({ chaptersDir, call })
    await tool.invoke(
      createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
      configCtx(),
    )
    expect(budgets).toEqual([4096])
  })

  it('throws a retryable error naming the budget when the model returns empty content', async () => {
    const tool = createBatchTitleTranslator({
      chaptersDir,
      call: async () => ({
        content: '   ',
        model: 'stub',
        tokens: 10,
        promptTokens: 8,
        completionTokens: 4090,
        finishReason: 'stop',
      }),
    })
    await expect(
      tool.invoke(createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }), configCtx()),
    ).rejects.toMatchObject({
      message: expect.stringMatching(
        /empty content.*4096-token budget.*translate\.title\.maxTokens/,
      ),
      retryable: true,
    })
  })

  it('reads the budget from settings and uses it for the call', async () => {
    const { call, budgets } = capturingCall(xmlReply([1], ['Глава 1: Дорога']))
    const tool = createBatchTitleTranslator({ chaptersDir, call })
    await tool.invoke(
      createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
      configCtx({ 'translate.title.maxTokens': 6000 }),
    )
    expect(budgets).toEqual([6000])
  })

  it('reads the budget from the env, which wins over settings', async () => {
    const fromEnv = capturingCall(xmlReply([1], ['Глава 1: Дорога']))
    await createBatchTitleTranslator({ chaptersDir, call: fromEnv.call }).invoke(
      createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
      configCtx({}, { MT_TRANSLATE_TITLE_MAX_TOKENS: '5000' }),
    )
    expect(fromEnv.budgets).toEqual([5000])

    const both = capturingCall(xmlReply([1], ['Глава 1: Дорога']))
    await createBatchTitleTranslator({ chaptersDir, call: both.call }).invoke(
      createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
      configCtx({ 'translate.title.maxTokens': '6000' }, { MT_TRANSLATE_TITLE_MAX_TOKENS: '5000' }),
    )
    expect(both.budgets).toEqual([5000])
  })

  it('rejects an invalid settings budget naming the key', async () => {
    const tool = createBatchTitleTranslator({
      chaptersDir,
      call: stubCall(xmlReply([1], ['Глава 1: Дорога'])),
    })
    await expect(
      tool.invoke(
        createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
        configCtx({ 'translate.title.maxTokens': 'zero' }),
      ),
    ).rejects.toThrow(/Invalid settings\.translate\.title\.maxTokens/)
  })

  describe('proper-noun title below the Cyrillic floor (T550)', () => {
    const batch = [
      { text: '# Chapter 1: The Road', targetLang: 'ru' },
      { text: '# Chapter 5: Kestrel Point', targetLang: 'ru' },
    ]
    const chapters = ['# Chapter 1: The Road\n\nBody.', '# Chapter 5: Kestrel Point\n\nBody.']

    function titledDir(glossary?: unknown, ruChapter5?: string): string {
      const dir = titlesDir()
      if (glossary !== undefined) {
        writeFileSync(join(dir, 'glossary.json'), JSON.stringify(glossary))
      }
      if (ruChapter5 !== undefined) {
        mkdirSync(join(dir, 'ru'), { recursive: true })
        writeFileSync(join(dir, 'ru', 'chapter5.md'), ruChapter5)
      }
      return dir
    }

    function batchExchange() {
      return createExchange(batch[0] as TitleInput, {
        items: batch,
        variables: [variable('chapters', chapters)],
      })
    }

    it('keeps a passing ru-doc title instead of pasting the Latin proper noun', async () => {
      const dir = titledDir(undefined, '# Глава 5: Кестрел-Пойнт\n\nТело.')
      const captures: LogCapture = { infos: [], warns: [] }
      const tool = createBatchTitleTranslator({
        chaptersDir: dir,
        reuseTitles: false,
        call: stubCall(xmlReply([1, 2], ['Глава 1: Дорога', 'Глава 5: Kestrel Point'])),
      })
      const out = await tool.invoke(batchExchange(), captureCtx(captures))
      expect(itemOf(out)).toEqual([
        { text: '# Глава 1: Дорога' },
        { text: '# Глава 5: Кестрел-Пойнт' },
      ])
      expect(captures.warns.join('\n')).toContain('title 2 kept from ru doc')
    })

    it('applies a pinned glossary render when no ru doc exists', async () => {
      const dir = titledDir({
        terms: [
          {
            id: 'kestrel-point',
            term: 'Kestrel Point',
            type: 'place',
            count: 3,
            firstChapter: 5,
            ru: 'Кестрел-Пойнт',
            aliases: [],
          },
        ],
      })
      const captures: LogCapture = { infos: [], warns: [] }
      const tool = createBatchTitleTranslator({
        chaptersDir: dir,
        reuseTitles: false,
        call: stubCall(xmlReply([1, 2], ['Глава 1: Дорога', 'Глава 5: Kestrel Point'])),
      })
      const out = await tool.invoke(batchExchange(), captureCtx(captures))
      expect(itemOf(out)).toEqual([
        { text: '# Глава 1: Дорога' },
        { text: '# Глава 5: Кестрел-Пойнт' },
      ])
      expect(captures.warns.join('\n')).toContain('title 2 glossary transliteration applied')
    })

    it('keeps the batch line with a warning when nothing pins the proper noun', async () => {
      const dir = titledDir()
      const captures: LogCapture = { infos: [], warns: [] }
      const tool = createBatchTitleTranslator({
        chaptersDir: dir,
        reuseTitles: false,
        call: stubCall(xmlReply([1, 2], ['Глава 1: Дорога', 'Глава 5: Kestrel Point'])),
      })
      const out = await tool.invoke(batchExchange(), captureCtx(captures))
      expect(itemOf(out)).toEqual([
        { text: '# Глава 1: Дорога' },
        { text: '# Глава 5: Kestrel Point' },
      ])
      expect(captures.warns.join('\n')).toContain('title 2 accepted below the Cyrillic floor')
    })

    it('still fails the batch on a non-ratio hard error', async () => {
      const dir = titledDir()
      const tool = createBatchTitleTranslator({
        chaptersDir: dir,
        reuseTitles: false,
        call: stubCall(xmlReply([1], ['Глава 5: <term>Kestrel Point</term>'])),
      })
      await expect(
        tool.invoke(createExchange({ text: '# Chapter 5: Kestrel Point', targetLang: 'ru' }), ctx),
      ).rejects.toMatchObject({ name: 'LineParityError', retryable: true })
    })
  })

  it('translates everything when reuseTitles is false', async () => {
    const dir = titlesDir({
      '1': { en: 'Chapter 1: The Road', ru: 'Глава 1: Дорога' },
    })
    let calls = 0
    const tool = createBatchTitleTranslator({
      chaptersDir: dir,
      reuseTitles: false,
      call: async () => {
        calls += 1
        return {
          content: xmlReply([1], ['Глава 1: Новый путь']),
          model: 'stub',
          tokens: 10,
          promptTokens: 8,
          completionTokens: 2,
          finishReason: 'stop',
        }
      },
    })
    const out = await tool.invoke(
      createExchange({ text: '# Chapter 1: The Road', targetLang: 'ru' }),
      ctx,
    )
    expect(calls).toBe(1)
    expect(itemOf(out)).toEqual({ text: '# Глава 1: Новый путь' })
  })
})
