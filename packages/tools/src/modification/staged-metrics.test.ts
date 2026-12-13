import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExchange, itemOf, withItem } from '@mt/core'
import type { MetricsEvent, Tool, ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import type { ChatCompletionInput } from '../core/openrouter-tool.js'
import type { TranslateInput, TranslateOutput } from '../core/translate-text.js'
import { analyzeOutputs } from './analyze-outputs.js'
import type { BookDoc } from './book-compiler.js'
import { bookCompilerBuild, bookCompilerValidate } from './book-compiler.js'
import { createBrowserTranslate } from './browser-translate.js'
import type { BrowserTranslateEngine } from './browser-translate.js'
import { chapterDocBuild, chapterDocEmit } from './chapter-doc.js'
import { mdFormatter } from './md-formatter.js'
import { createParagraphTranslator } from './paragraph-translator.js'
import { createProofreadTool } from './proofread.js'
import { createTitleTranslator } from './title-translator.js'
import { toMarkdown } from './to-markdown.js'
import { createTranslateOutputs } from './translate-outputs.js'

/** Run context with an in-memory metrics recorder, plus the events it collected. */
function metricsHarness() {
  const events: MetricsEvent[] = []
  const ctx = {
    run: {
      runId: 'run-1',
      pipelineId: 'pipe-1',
      global: { settings: {}, env: {} },
      metrics: {
        runId: 'run-1',
        record: (event: MetricsEvent) => events.push(event),
        close: async () => {},
      },
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    },
    step: { stepId: 'tool-stage-1', name: 'tool', type: 'tool', index: 0 },
  } as unknown as ToolContext
  return { ctx, events }
}

/** Assert one `ok` stage row per expected stage path, in order. */
function expectStages(events: MetricsEvent[], expected: string[][]): void {
  const stages = events.filter((event) => event.stepType === 'stage')
  expect(stages.map((event) => event.stagePath)).toEqual(expected)
  expect(stages.every((event) => event.outcome === 'ok')).toBe(true)
}

/** Translator that echoes back the requested text, so the slot chains run without an LLM. */
const echoTranslator: Tool<TranslateInput, TranslateOutput> = {
  name: 'echo-translator',
  version: '1.0.0',
  description: 'Echoes the requested text.',
  invoke: async (env) => withItem(env, { translatedText: itemOf(env).text }),
}

/** Engine that echoes its input, so the browser chain runs without Chrome. */
function echoEngine(): BrowserTranslateEngine {
  return { translate: async (input) => input.text }
}

/** LLM call that turns a proofread `<results>` request into a `<proofread>` answer. */
function proofreadCall() {
  const call = async (input: ChatCompletionInput) => {
    const content = input.messages[0]?.content ?? ''
    const xml = /(<results>[\s\S]*?<\/results>)/.exec(content)?.[1] ?? content
    const answer = xml.replace(/<text>/g, '<proofread>').replace(/<\/text>/g, '</proofread>')
    return {
      content: `<?xml version="1.0" encoding="UTF-8"?>\n${answer}`,
      model: 'mock',
      tokens: 1,
      promptTokens: 1,
      completionTokens: 1,
    }
  }
  return call
}

describe('modification tool stage metrics', () => {
  it('md-formatter records options, format and record', async () => {
    const { ctx, events } = metricsHarness()
    await mdFormatter.invoke(createExchange('# Title\n\nSome text.', { id: 'ex-md' }), ctx)
    expectStages(events, [
      ['md-formatter', 'options'],
      ['md-formatter', 'format'],
      ['md-formatter', 'record'],
    ])
    expect(events.find((event) => event.stepType === 'stage')?.exchangeId).toBe('ex-md')
  })

  it('to-markdown records normalize, render and record', async () => {
    const { ctx, events } = metricsHarness()
    await toMarkdown.invoke(createExchange({ title: 'Title', body: 'Body.' }), ctx)
    expectStages(events, [
      ['to-markdown', 'normalize'],
      ['to-markdown', 'render'],
      ['to-markdown', 'record'],
    ])
  })

  it('analyze-outputs records collect, chapter-intents, glossary-intents and report', async () => {
    const { ctx, events } = metricsHarness()
    await analyzeOutputs.invoke(createExchange('# Chapter 1\n\nBody.', { id: 'ex-an' }), ctx)
    expectStages(events, [
      ['analyze-outputs', 'collect'],
      ['analyze-outputs', 'chapter-intents'],
      ['analyze-outputs', 'glossary-intents'],
      ['analyze-outputs', 'report'],
    ])
  })

  it('translate-outputs records collect, group, chapters, titles and report', async () => {
    const { ctx, events } = metricsHarness()
    const chaptersDir = mkdtempSync(join(tmpdir(), 'mt-metrics-'))
    const tool = createTranslateOutputs({ chaptersDir })
    await tool.invoke(
      createExchange({ en: '# Chapter 1\n\nBody.', ru: '# Глава 1\n\nТекст.' }),
      ctx,
    )
    expectStages(events, [
      ['translate-outputs', 'collect'],
      ['translate-outputs', 'group'],
      ['translate-outputs', 'chapters'],
      ['translate-outputs', 'titles'],
      ['translate-outputs', 'report'],
    ])
  })

  it('chapter-doc-build records frontmatter, build, serialize and record', async () => {
    const { ctx, events } = metricsHarness()
    await chapterDocBuild.invoke(createExchange({ title: 'Title', body: 'Body.', number: 1 }), ctx)
    expectStages(events, [
      ['chapter-doc-build', 'frontmatter'],
      ['chapter-doc-build', 'build'],
      ['chapter-doc-build', 'serialize'],
      ['chapter-doc-build', 'record'],
    ])
  })

  it('chapter-doc-emit records target and intent', async () => {
    const { ctx, events } = metricsHarness()
    await chapterDocEmit.invoke(
      createExchange('# Chapter\n\nBody.', { meta: { chapterNum: 2 } }),
      ctx,
    )
    expectStages(events, [
      ['chapter-doc-emit', 'target'],
      ['chapter-doc-emit', 'intent'],
    ])
  })

  it('book-compiler-build records read-chapters, toc and record', async () => {
    const { ctx, events } = metricsHarness()
    await bookCompilerBuild.invoke(createExchange(['# Chapter 1\n\nBody.']), ctx)
    expectStages(events, [
      ['book-compiler-build', 'read-chapters'],
      ['book-compiler-build', 'toc'],
      ['book-compiler-build', 'record'],
    ])
  })

  it('book-compiler-validate records validate and record', async () => {
    const { ctx, events } = metricsHarness()
    const book: BookDoc = { title: 'Book', chapters: [], toc: [], warnings: [] }
    await bookCompilerValidate.invoke(createExchange(book), ctx)
    expectStages(events, [
      ['book-compiler-validate', 'validate'],
      ['book-compiler-validate', 'record'],
    ])
  })

  it('proofread records prepare, plan, run and assemble', async () => {
    const { ctx, events } = metricsHarness()
    const tool = createProofreadTool({ call: proofreadCall() })
    await tool.invoke(createExchange('One paragraph.'), ctx)
    expectStages(events, [
      ['proofread', 'prepare'],
      ['proofread', 'plan'],
      ['proofread', 'run'],
      ['proofread', 'assemble'],
    ])
  })

  it('title-translator assemble records build and record', async () => {
    const { ctx, events } = metricsHarness()
    const tool = createTitleTranslator({ translate: echoTranslator })
    await tool.invoke(createExchange({ text: '# Title\n\nBody.', targetLang: 'ru' }), ctx)
    expectStages(
      events.filter((event) => event.toolName === 'title-translator:assemble'),
      [
        ['title-translator:assemble', 'build'],
        ['title-translator:assemble', 'record'],
      ],
    )
  })

  it('paragraph-translator translate records translate and record', async () => {
    const { ctx, events } = metricsHarness()
    const tool = createParagraphTranslator({ translate: echoTranslator })
    await tool.invoke(
      createExchange({ text: '# Title\n\nPara one.\n\nPara two.', targetLang: 'ru' }),
      ctx,
    )
    expectStages(
      events.filter((event) => event.toolName === 'paragraph-translator:translate'),
      [
        ['paragraph-translator:translate', 'translate'],
        ['paragraph-translator:translate', 'record'],
      ],
    )
  })

  it('paragraph-translator assemble records rebuild and record', async () => {
    const { ctx, events } = metricsHarness()
    const tool = createParagraphTranslator({ translate: echoTranslator })
    await tool.invoke(
      createExchange({ text: '# Title\n\nPara one.\n\nPara two.', targetLang: 'ru' }),
      ctx,
    )
    expectStages(
      events.filter((event) => event.toolName === 'paragraph-translator:assemble'),
      [
        ['paragraph-translator:assemble', 'rebuild'],
        ['paragraph-translator:assemble', 'record'],
      ],
    )
  })

  it('browser-translate records engine, translate and record', async () => {
    const { ctx, events } = metricsHarness()
    const tool = createBrowserTranslate({ engine: echoEngine() })
    await tool.invoke(createExchange({ text: 'Hello.', targetLang: 'ru' }), ctx)
    expectStages(events, [
      ['browser-translate', 'engine'],
      ['browser-translate', 'translate'],
      ['browser-translate', 'record'],
    ])
  })
})
