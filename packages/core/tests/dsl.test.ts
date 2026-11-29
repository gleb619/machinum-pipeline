import { describe, expect, it } from 'vitest'
import { PipelineBuilder, definePipeline, defineTool, source, target } from '../src/dsl.js'
import { createExchange, itemOf } from '../src/exchange.js'
import { Book, Chapter, Paragraph, ParagraphLine } from '../src/types.js'
import type { Envelope, RetryPolicy } from '../src/types.js'
import { registry } from '../src/uri.js'

// Register jsonl scheme for tests
registry.registerSource('jsonl', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable',
  async *start() {
    yield createExchange({}, { meta: {} })
  },
  async *resume() {
    yield createExchange({}, { meta: {} })
  },
}))
registry.registerTarget('jsonl', (uri) => ({
  uri: uri.raw,
  async open() {},
  async write() {},
  async close() {},
}))

describe('DSL', () => {
  it('T002-02: definePipeline returns a PipelineBuilder', () => {
    const builder = definePipeline({
      id: 'test',
      retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
      onError: 'fail-run',
    })
    expect(builder).toBeInstanceOf(PipelineBuilder)
  })

  it('T002-03: builder produces a pipeline via .to()', () => {
    // Register jsonl source/target for tests
    const testUri = 'jsonl://./test.jsonl'

    const pipeline = definePipeline({
      id: 'test-pipeline',
      retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
      onError: 'fail-run',
    })
      .from(source(testUri))
      .to(target(testUri))

    expect(pipeline.id).toBe('test-pipeline')
    expect(pipeline.retry.max).toBe(3)
    expect(pipeline.steps.length).toBe(2)
    expect(pipeline.steps[0]?.type).toBe('source')
    expect(pipeline.steps[1]?.type).toBe('target')
  })

  it('T002-04: supports .use() and the batch subflow', () => {
    const tool = defineTool({
      name: 'uppercase',
      version: '1.0.0',
      description: 'Test tool that converts text to uppercase.',
      invoke: async (env) => env,
    })
    const batchChild = definePipeline({ id: 'batch-child' }).tap(async () => {})

    const pipeline = definePipeline({
      id: 'with-tool',
      retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
      onError: 'fail-run',
    })
      .from(source('jsonl://./input.jsonl'))
      .use(tool)
      .subflow('batch://?size=5', batchChild)
      .to(target('jsonl://./output.jsonl'))

    expect(pipeline.steps.length).toBe(4)
    expect(pipeline.steps[0]?.type).toBe('source')
    expect(pipeline.steps[1]?.type).toBe('tool')
    expect(pipeline.steps[2]?.type).toBe('batch')
    expect(pipeline.steps[3]?.type).toBe('target')
  })

  it('T002-06: defineTool creates a Tool with metadata', () => {
    const tool = defineTool({
      name: 'test-tool',
      version: '1.0.0',
      description: 'Test tool for unit tests.',
      invoke: async (env) => env,
    })

    expect(tool.name).toBe('test-tool')
    expect(tool.version).toBe('1.0.0')
    expect(tool.cacheable).toBeUndefined()
  })

  it('T002-08: defineTool supports cacheable configuration', () => {
    const tool = defineTool({
      name: 'cached-tool',
      version: '2.0.0',
      description: 'Test tool with cacheable configuration.',
      invoke: async (env) => env,
      cacheable: true,
    })

    expect(tool.name).toBe('cached-tool')
    expect(tool.cacheable).toBe(true)
  })

  it('T002-01: batch://slide operator adds correct step', () => {
    const pipeline = definePipeline({
      id: 'slide-test',
      retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
      onError: 'fail-run',
    })
      .from(source('jsonl://./input.jsonl'))
      .subflow(
        'batch://slide?size=10',
        definePipeline({ id: 'slide-child' }).tap(async () => {}),
      )
      .to(target('jsonl://./output.jsonl'))

    expect(pipeline.steps.length).toBe(3)
    expect(pipeline.steps[1]?.type).toBe('batch')
    expect(pipeline.steps[1]?.config.size).toBe(10)
    expect(pipeline.steps[1]?.config.slide).toBe(true)
  })

  it('T002-05: tool retry overrides are stored correctly', () => {
    const tool = defineTool({
      name: 'retry-tool',
      version: '1.0.0',
      description: 'Test tool for retry override tests.',
      invoke: async (env) => env,
    })

    const pipeline = definePipeline({
      id: 'retry-override-test',
      retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
      onError: 'fail-run',
    })
      .from(source('jsonl://./input.jsonl'))
      .use(tool, { retry: { max: 10, backoffMs: 2000, strategy: 'fixed' } })
      .to(target('jsonl://./output.jsonl'))

    const config = pipeline.steps[1]?.config as { retry: RetryPolicy }
    expect(config.retry.max).toBe(10)
    expect(config.retry.backoffMs).toBe(2000)
    expect(config.retry.strategy).toBe('fixed')
  })

  it('T002-07: pipeline builds with all operator types', () => {
    const tool = defineTool({
      name: 'test-tool',
      version: '1.0.0',
      description: 'Test tool for operator chain tests.',
      invoke: async (env) => env,
    })
    const batchChild = definePipeline({ id: 'chain-batch-child' }).tap(async () => {})

    const pipeline = definePipeline({
      id: 'full-chain-test',
      retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
      onError: 'fail-run',
    })
      .from(source('jsonl://./input.jsonl'))
      .use(tool)
      .subflow('batch://?size=5', batchChild)
      .subflow('batch://slide?size=3', batchChild)
      .to(target('jsonl://./output.jsonl'))

    expect(pipeline.steps.length).toBe(5)
    expect(pipeline.steps.map((s) => s.type)).toEqual([
      'source',
      'tool',
      'batch',
      'batch',
      'target',
    ])
  })

  it('T002-09: defineSource and defineTarget resolve correctly', () => {
    const testUri = 'jsonl://./test.jsonl'

    const src = source(testUri)
    const tgt = target(testUri)

    expect(src.uri).toBe(testUri)
    expect(tgt.uri).toBe(testUri)
  })

  it('T002-10: defineTool correctly sets idempotent flag', () => {
    const tool = defineTool({
      name: 'idempotent-tool',
      version: '1.0.0',
      description: 'Test tool for idempotent flag tests.',
      invoke: async (env) => env,
      idempotent: true,
    })

    expect(tool.idempotent).toBe(true)
  })

  it('T002-10b: defineTool copies args onto the tool', () => {
    const tool = defineTool<string, string>({
      name: 'arg-tool',
      version: '1.0.0',
      description: 'Tool declaring arguments.',
      args: [
        {
          name: 'item',
          target: 'item',
          type: 'string',
          required: true,
          description: 'Input text',
        },
        {
          name: 'meta.lang',
          target: 'meta',
          type: 'string',
          required: false,
          default: 'en',
          description: 'Language code',
        },
      ],
      invoke: async (env) => env,
    })

    expect(tool.args).toBeDefined()
    expect(tool.args).toHaveLength(2)
    expect(tool.args?.[0]?.name).toBe('item')
    expect(tool.args?.[0]?.target).toBe('item')
    expect(tool.args?.[0]?.required).toBe(true)
    expect(tool.args?.[1]?.name).toBe('meta.lang')
    expect(tool.args?.[1]?.default).toBe('en')
  })

  it('T002-11: domain models are correctly defined (type check)', () => {
    const book = new Book({ id: 'book-1', ruName: 'Test Book', author: 'Test Author' })
    const chapter = new Chapter({
      id: 'chap-1',
      meta: { bookId: 'book-1' },
      text: '# Chapter 1\n\nContent',
    })
    const paragraph = new Paragraph({
      id: 'para-1',
      chapterId: 'chap-1',
      text: 'Paragraph content',
    })
    const line = new ParagraphLine({ id: 'line-1', paragraphId: 'para-1', text: 'Line text' })

    expect(book.id).toBe('book-1')
    expect(book.ruName).toBe('Test Book')
    expect(chapter.title).toBe('Chapter 1')
    expect(chapter.content).toBe('Content')
    expect(paragraph.text).toBe('Paragraph content')
    expect(line.text).toBe('Line text')
  })

  it('T002-12: Envelope structure is correct', () => {
    const envelope: Envelope<string> = createExchange('test-item', {
      id: 'ex-test',
      meta: {
        chapterId: 'chap-1',
      },
      variables: [],
    })
    expect(itemOf(envelope)).toBe('test-item')
    expect(envelope.meta.chapterId).toBe('chap-1')
  })
})
