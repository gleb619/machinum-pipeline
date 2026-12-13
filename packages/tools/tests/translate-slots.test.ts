import { createExchange, defineTool, getVariable, itemOf, withItem } from '@mt/core'
import type { Tool, ToolContext } from '@mt/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockLlmCall } from '../src/core/llm-gate.js'
import { llmTranslate } from '../src/core/llm-translate.js'
import {
  type TranslateInput,
  type TranslateOutput,
  createTranslateText,
  translateText,
} from '../src/core/translate-text.js'
import {
  type ParagraphTranslatorState,
  createParagraphTranslator,
  paragraphTranslator,
} from '../src/modification/paragraph-translator.js'
import {
  type TitleTranslatorState,
  createTitleTranslator,
  titleTranslator,
} from '../src/modification/title-translator.js'
import { varsOf } from './helpers/llm-vars.js'

const ctx = {} as ToolContext

afterEach(() => vi.unstubAllGlobals())

/** Offline translator: wraps the text in «t»...«/t». */
const mockTranslator = defineTool<TranslateInput, TranslateOutput>({
  name: 'mock-translator',
  version: '1.0.0',
  description: 'Offline mock translator.',
  invoke: async (env) => withItem(env, { translatedText: `«t»${itemOf(env).text}«/t»` }),
})

function wrap(tool: Tool<TranslateInput, TranslateOutput>) {
  return tool.invoke(
    createExchange({ text: 'hello', targetLang: 'ru' }, { id: 'ex-test', meta: {}, variables: [] }),
    ctx,
  )
}

describe('translateText (composable)', () => {
  it('keeps name/version and exposes gate slots', () => {
    expect(translateText.name).toBe('translate-text')
    expect(translateText.version).toBe('1.0.0')
    expect(typeof translateText.invoke).toBe('function')
    expect(Object.keys(translateText.slots)).toEqual(['prepare', 'fit', 'call', 'parse', 'emit'])
  })

  it('default call backend POSTs to the router /api/translate', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: { body: string }) => {
        calls.push({ url, body: JSON.parse(init.body) })
        return new Response(JSON.stringify({ translatedText: 'привет', model: 'm', tokens: 3 }), {
          status: 200,
        })
      }),
    )
    const out = await wrap(translateText)
    expect(itemOf(out)).toEqual({ translatedText: 'привет', model: 'm', tokens: 3 })
    expect(calls[0]?.url).toBe('http://localhost:7777/api/translate')
    expect(calls[0]?.body).toEqual({ text: 'hello', targetLang: 'ru', sourceLang: undefined })
    expect(varsOf(out)).toMatchObject({ translated: true, count: 1 })
  })

  it('router failure keeps the legacy error message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 500 })),
    )
    await expect(wrap(translateText)).rejects.toThrow('Translation failed: 500 nope')
  })

  it('llm backend with a mocked call: shared prompts with llmTranslate', async () => {
    const tool = createTranslateText({ backend: 'llm' })
    const mock = mockLlmCall(['привет'])
    const out = await tool
      .with({ call: mock })
      .invoke(
        createExchange(
          { text: 'hello', targetLang: 'ru', sourceLang: 'en' },
          { id: 'ex-test', meta: {}, variables: [] },
        ),
        ctx,
      )
    expect(itemOf(out)).toMatchObject({ translatedText: 'привет' })
    expect(varsOf(out)).toMatchObject({ translated: true })
    expect(mock.calls[0]?.messages[0]).toMatchObject({ role: 'system' })
    expect(mock.calls[0]?.messages[0]?.content).toContain('en')
    expect(mock.calls[0]?.messages[0]?.content).toContain('ru')
    expect(mock.calls[0]?.messages[1]).toMatchObject({ role: 'user', content: 'hello' })
  })

  it('strips the <terms> report block and <think> from the model reply', async () => {
    const tool = createTranslateText({ backend: 'llm' })
    const reply =
      '<think>hm</think>привет мир <terms>\\[{"term":"Aldric","ru":"Алдрик","type":"character"}]</terms>'
    const out = await tool
      .with({ call: mockLlmCall([reply]) })
      .invoke(
        createExchange(
          { text: 'hello', targetLang: 'ru' },
          { id: 'ex-test', meta: {}, variables: [] },
        ),
        ctx,
      )
    expect(itemOf(out)).toMatchObject({ translatedText: 'привет мир' })
  })

  it('translateText and llmTranslate share the implementation', () => {
    // same slot layout, same normalize/toOutput (no duplicated prompt/parse logic)
    expect(Object.keys(llmTranslate.slots)).toEqual(Object.keys(translateText.slots))
    const viaLlmTranslate = llmTranslate.with({ call: mockLlmCall(['x']) })
    const viaTranslateText = createTranslateText({ backend: 'llm' }).with({
      call: mockLlmCall(['x']),
    })
    return Promise.all([
      viaLlmTranslate.invoke(
        createExchange({ text: 'a', targetLang: 'ru' }, { id: 'ex-test', meta: {}, variables: [] }),
        ctx,
      ),
      viaTranslateText.invoke(
        createExchange({ text: 'a', targetLang: 'ru' }, { id: 'ex-test', meta: {}, variables: [] }),
        ctx,
      ),
    ]).then(([a, b]) => {
      expect(itemOf(a)).toEqual(itemOf(b))
      expect(varsOf(a)).toMatchObject({ translated: true })
    })
  })
})

describe('titleTranslator / paragraphTranslator (composable)', () => {
  const docChapter = `---
title: The Road
---

# The Road

Body text here.
`

  it('titleTranslator translates the doc title via the translate slot', async () => {
    const tool = createTitleTranslator({ translate: mockTranslator })
    const out = await tool.invoke(
      createExchange(
        { text: docChapter, targetLang: 'ru' },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    expect(itemOf(out).titleTranslated).toBe(true)
    expect(itemOf(out).text).toContain('«t»The Road«/t»')
    expect(varsOf(out)).toMatchObject({ titleTranslated: true, count: 1 })
  })

  it('titleTranslator translates an H1-only chapter', async () => {
    const out = await createTitleTranslator({ translate: mockTranslator }).invoke(
      createExchange(
        { text: '# Hello\n\npara', targetLang: 'ru' },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    expect(itemOf(out).text).toContain('«t»Hello«/t»')
  })

  it('.with({ translate }) swaps the translator for the whole tool', async () => {
    const slotMock = defineTool<TitleTranslatorState, TitleTranslatorState>({
      name: 'state-mock',
      version: '1.0.0',
      description: 'state-level mock translate slot',
      invoke: async (env) =>
        withItem(env, {
          ...itemOf(env),
          translatedTitle: `«m»${itemOf(env).title ?? ''}«/m»`,
        }),
    })
    const out = await titleTranslator
      .with({ translate: slotMock })
      .invoke(
        createExchange(
          { text: docChapter, targetLang: 'ru' },
          { id: 'ex-test', meta: {}, variables: [] },
        ),
        ctx,
      )
    expect(itemOf(out).text).toContain('«m»The Road«/m»')
  })

  it('batched envelopes keep per-item results', async () => {
    const out = await createTitleTranslator({ translate: mockTranslator }).invoke(
      createExchange(
        { text: docChapter, targetLang: 'ru' },
        {
          id: 'ex-test',
          meta: {},
          variables: [],
          items: [
            { text: docChapter, targetLang: 'ru' },
            { text: 'no title markers here', targetLang: 'ru' },
          ],
        },
      ),
      ctx,
    )
    expect(Array.isArray(itemOf(out))).toBe(true)
    expect(getVariable(out, 'count')).toBe(2)
  })

  it('paragraphTranslator translates each paragraph and rebuilds the doc', async () => {
    const out = await createParagraphTranslator({ translate: mockTranslator }).invoke(
      createExchange(
        { text: docChapter, targetLang: 'ru' },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    expect(itemOf(out).paragraphsTranslated).toBe(1)
    expect(itemOf(out).text).toContain('«t»Body text here.«/t»')
    expect(getVariable(out, 'paragraphsTranslated')).toBe(1)
  })

  it('paragraphTranslator falls back to raw paragraph splitting', async () => {
    const out = await createParagraphTranslator({ translate: mockTranslator }).invoke(
      createExchange(
        { text: 'First para here.\n\nSecond para here.', targetLang: 'ru' },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    expect(itemOf(out).paragraphsTranslated).toBe(2)
    expect(itemOf(out).text).toContain('«t»First para here.«/t»')
    expect(itemOf(out).text).toContain('«t»Second para here.«/t»')
  })

  it('paragraph translator bounds in-flight calls and preserves order', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const started: Array<() => void> = []
    const tracker = defineTool<TranslateInput, TranslateOutput>({
      name: 'tracker-translator',
      version: '1.0.0',
      description: 'Tracks in-flight calls; resolves when released.',
      invoke: async (env) => {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        await new Promise<void>((resolve) => started.push(resolve))
        inFlight--
        return withItem(env, { translatedText: `«t»${itemOf(env).text}«/t»` })
      },
    })
    const tool = createParagraphTranslator({ translate: tracker, concurrency: 3 })
    const paras = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5']
    const pending = tool.invoke(
      createExchange(
        { text: paras.join('\n\n'), targetLang: 'ru' },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    await vi.waitFor(() => expect(started).toHaveLength(3))
    expect(maxInFlight).toBe(3)
    for (const release of started.splice(0)) release()
    await vi.waitFor(() => expect(started).toHaveLength(3))
    expect(maxInFlight).toBe(3)
    for (const release of started.splice(0)) release()
    const out = await pending
    expect(itemOf(out).paragraphsTranslated).toBe(6)
    expect(itemOf(out).text).toBe(paras.map((p) => `«t»${p}«/t»`).join('\n\n'))
  })

  it('memoizes paragraph results across retries: only failed paragraphs are re-translated', async () => {
    const calls: string[] = []
    let failed = false
    const flaky = defineTool<TranslateInput, TranslateOutput>({
      name: 'flaky-translator',
      version: '1.0.0',
      description: 'Fails once on p3.',
      invoke: async (env) => {
        calls.push(itemOf(env).text)
        if (itemOf(env).text === 'p3' && !failed) {
          failed = true
          throw new Error('boom p3')
        }
        return withItem(env, { translatedText: `«t»${itemOf(env).text}«/t»` })
      },
    })
    const tool = createParagraphTranslator({ translate: flaky, concurrency: 2 })
    const paras = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5']
    const input = { text: paras.join('\n\n'), targetLang: 'ru' }
    await expect(
      tool.invoke(createExchange(input, { id: 'ex-test', meta: {}, variables: [] }), ctx),
    ).rejects.toThrow('boom p3')
    const out = await tool.invoke(
      createExchange(input, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(itemOf(out).text).toBe(paras.map((p) => `«t»${p}«/t»`).join('\n\n'))
    expect(calls.filter((c) => c === 'p3')).toHaveLength(2)
    expect(calls.filter((c) => c !== 'p3')).toEqual(['p0', 'p1', 'p2', 'p4', 'p5'])
  })

  it('skips the memo when the translator is non-idempotent', async () => {
    const calls: string[] = []
    let failed = false
    const nonIdempotent = defineTool<TranslateInput, TranslateOutput>({
      name: 'non-idempotent-translator',
      version: '1.0.0',
      description: 'Fails once; not idempotent.',
      idempotent: false,
      invoke: async (env) => {
        calls.push(itemOf(env).text)
        if (!failed) {
          failed = true
          throw new Error('boom once')
        }
        return withItem(env, { translatedText: `«t»${itemOf(env).text}«/t»` })
      },
    })
    const tool = createParagraphTranslator({ translate: nonIdempotent })
    const input = { text: 'para one\n\npara two', targetLang: 'ru' }
    await expect(
      tool.invoke(createExchange(input, { id: 'ex-test', meta: {}, variables: [] }), ctx),
    ).rejects.toThrow('boom once')
    await tool.invoke(createExchange(input, { id: 'ex-test', meta: {}, variables: [] }), ctx)
    // no memo: the retry re-translates every paragraph
    expect(calls).toEqual(['para one', 'para two', 'para one', 'para two'])
  })

  it('.with({ translate }) swaps the paragraph translator too', async () => {
    const slotMock = defineTool<ParagraphTranslatorState, ParagraphTranslatorState>({
      name: 'state-mock-p',
      version: '1.0.0',
      description: 'state-level mock translate slot',
      invoke: async (env) =>
        withItem(env, {
          ...itemOf(env),
          translated: itemOf(env).paragraphs.map((p) => `«p»${p}«/p»`),
        }),
    })
    const out = await paragraphTranslator
      .with({ translate: slotMock })
      .invoke(
        createExchange(
          { text: docChapter, targetLang: 'ru' },
          { id: 'ex-test', meta: {}, variables: [] },
        ),
        ctx,
      )
    expect(itemOf(out).text).toContain('«p»Body text here.«/p»')
  })
})
