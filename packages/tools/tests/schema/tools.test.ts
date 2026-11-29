import { createExchange, getVariable, itemOf } from '@mt/core'
import type { Exchange } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import { readDoc, schemaDocWriter, writeDoc } from '../../src/modification/schema-doc.js'
import type { SchemaDocEnvelope } from '../../src/modification/schema-doc.js'
import { countWords, metadataGroundTruth, readChapter } from '../../src/normalization/schema/doc.js'
import { entitiesTool } from '../../src/normalization/schema/entities.js'
import { metadataTool } from '../../src/normalization/schema/metadata.js'
import { schemaTool } from '../../src/normalization/schema/schema.js'
import { summaryTool } from '../../src/normalization/schema/summary.js'
import { createSummaryTool } from '../../src/normalization/schema/summary.js'
import { createVocabularyTool, vocabularyTool } from '../../src/normalization/schema/vocabulary.js'
import { exchangeOf } from '../exchange-helper.js'
import {
  CHAPTER,
  CHAPTER_TWO,
  ENTITIES_REPLY,
  SCHEMA_REPLY,
  SUMMARY_REPLY,
  VOCABULARY_REPLY,
  installRouter,
  toolContext,
} from './mock-router.js'
import type { MockRouter } from './mock-router.js'

let router: MockRouter | undefined

afterEach(() => {
  router?.restore()
  router = undefined
})

const UNAVAILABLE = () => installRouter([{ status: 503, body: 'no keys left' }])

/** The shape a real model returns when the default prompt asks for a `- ` bullet list. */
const BULLET_REPLY = [
  '- Sir Aldric rides out of Thornhaven at dawn with his grey mare.',
  '- The road into the Darkwood narrows until the trees close in.',
  '- Aldric counts his coins and thinks of the Duke’s tribunal in Thornhaven.',
  '- He promised the miller’s daughter he would return before the harvest festival.',
].join('\n')

function envelopeOf(item: string, fields: Record<string, unknown> = {}) {
  return exchangeOf(item, fields)
}

function docWith(overrides: Partial<SchemaDocEnvelope>): SchemaDocEnvelope {
  return {
    title: 'Chapter 1: Test',
    metadata: { chapter: 1, wordCount: 40, tokenCount: 55, charLength: 260 },
    summary: 'Sir Aldric rode to Thornhaven.',
    entities: [],
    vocabulary: [],
    ...overrides,
  }
}

describe('summaryTool (LLM)', () => {
  it('stores the LLM summary in meta.summary and records one attempt', async () => {
    router = installRouter([SUMMARY_REPLY])

    const result = await summaryTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(itemOf(result)).toBe(CHAPTER)
    expect(getVariable(result, 'summary')).toBe(SUMMARY_REPLY)
    expect(getVariable(result, 'summaryLlm')).toMatchObject({ attempts: 1, fallbackUsed: false })
  })

  it('renders the chapter into the prompt', async () => {
    router = installRouter([SUMMARY_REPLY])

    await summaryTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(router.lastPrompt()).toContain('Chapter 1: The Road from Thornhaven')
    expect(router.lastPrompt()).toContain('harvest festival')
  })

  it('composes the default system prompt from the summary.* + llm.format.* blocks', async () => {
    router = installRouter([SUMMARY_REPLY])

    await createSummaryTool().invoke(envelopeOf(CHAPTER), toolContext())

    const system = router.calls[0]?.messages[0]?.content ?? ''
    expect(system).toContain('Web Novel Summary Notes Generator')
    expect(system).toContain('Input format (plain mode)')
    expect(system).toContain('Output contract (brief bullet-list mode)')
  })

  it('retries with feedback when the answer is rejected, then accepts', async () => {
    router = installRouter(['# Chapter summary\n\nAldric travels.', SUMMARY_REPLY])

    const result = await summaryTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'summary')).toBe(SUMMARY_REPLY)
    expect(getVariable(result, 'summaryLlm')).toMatchObject({ attempts: 2, fallbackUsed: false })
    expect(router.calls).toHaveLength(2)
    expect(router.lastPrompt()).toContain('rejected (attempt 1 of 3)')
  })

  it('accepts the pure bullet-list reply its default prompt asks for', async () => {
    router = installRouter([BULLET_REPLY])

    const result = await summaryTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'summaryLlm')).toMatchObject({ attempts: 1, fallbackUsed: false })
    expect(getVariable(result, 'summary')).toBe(
      BULLET_REPLY.replace(/^- /gm, '').replace(/\n/g, ' '),
    )
  })

  it('retries when the summary omits the chapter content', async () => {
    router = installRouter(['A man went on a journey somewhere.', SUMMARY_REPLY])

    const result = await summaryTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'summary')).toBe(SUMMARY_REPLY)
    expect(getVariable(result, 'summaryLlm')).toMatchObject({ attempts: 2 })
  })

  it('falls back to the schema-doc summary when the router is unavailable', async () => {
    router = UNAVAILABLE()

    const result = await summaryTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'summary')).toContain('Sir Aldric rode out of Thornhaven at dawn')
    expect(getVariable(result, 'summary')).toContain('harvest festival')
    expect(getVariable(result, 'summaryLlm')).toMatchObject({ attempts: 3, fallbackUsed: true })
    expect(JSON.stringify(getVariable(result, 'summaryLlm'))).toContain('503')
  })

  it('keeps the whole body when a plain chapter has an inner H1', async () => {
    router = UNAVAILABLE()

    const result = await summaryTool.invoke(
      envelopeOf('# Chapter 1: Origin\n\nFirst paragraph.\n\n# The Backstory'),
      toolContext(),
    )

    expect(getVariable(result, 'summary')).toContain('First paragraph.')
    expect(getVariable(result, 'summary')).toContain('The Backstory')
  })

  it('reads the existing Summary section of a schema-doc when the router is unavailable', async () => {
    router = UNAVAILABLE()
    const md = writeDoc(docWith({ summary: 'This is a summary of the test chapter.' }))

    const result = await summaryTool.invoke(envelopeOf(md), toolContext())

    expect(getVariable(result, 'summary')).toBe('This is a summary of the test chapter.')
  })

  it('accepts a custom prompt and model from the tool options', async () => {
    router = installRouter([SUMMARY_REPLY])
    const tool = createSummaryTool({
      model: 'anthropic/claude-sonnet-4',
      systemPrompt: 'You are a pirate. Summarise for {{title}}.',
      userPrompt: 'Yarr, summarise: {{body}}',
    })

    const result = await tool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'summary')).toBe(SUMMARY_REPLY)
    expect(router.calls[0]?.model).toBe('anthropic/claude-sonnet-4')
    expect(router.calls[0]?.messages[0]?.content).toBe(
      'You are a pirate. Summarise for Chapter 1: The Road from Thornhaven.',
    )
    expect(router.lastPrompt()).toContain('Yarr, summarise:')
  })

  it('reads per-envelope prompt and model overrides from meta', async () => {
    router = installRouter([SUMMARY_REPLY])

    await summaryTool.invoke(
      exchangeOf(CHAPTER, {
        schemaDocLlm: { model: 'meta/model' },
        summaryPrompt: 'custom: {{title}}',
      }),
      toolContext(),
    )

    expect(router.calls[0]?.model).toBe('meta/model')
    expect(router.lastPrompt()).toBe('custom: Chapter 1: The Road from Thornhaven')
  })

  it('uses an injected LLM backend instead of the router proxy', async () => {
    router = installRouter(['router answer'])
    const tool = createSummaryTool({
      call: async () => ({
        content: SUMMARY_REPLY,
        model: 'my/model',
        tokens: 30,
        promptTokens: 20,
        completionTokens: 10,
      }),
    })

    const result = await tool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'summary')).toBe(SUMMARY_REPLY)
    expect(getVariable(result, 'summaryLlm')).toMatchObject({
      attempts: 1,
      fallbackUsed: false,
      model: 'my/model',
    })
    expect(router.calls).toHaveLength(0)
  })

  it('processes batched envelopes and keeps per-item summaries', async () => {
    router = installRouter((_call, index) =>
      index === 0 ? SUMMARY_REPLY : 'Aldric is ambushed in the Darkwood by the Duke’s men.',
    )
    const env = exchangeOf(CHAPTER, {}, [CHAPTER, CHAPTER_TWO])

    const result = await summaryTool.invoke(env, toolContext())

    expect(getVariable(result, 'summary')).toBe(SUMMARY_REPLY)
    expect(getVariable(result, 'summaryByItem')).toEqual([
      SUMMARY_REPLY,
      'Aldric is ambushed in the Darkwood by the Duke’s men.',
    ])
    expect(getVariable(result, 'summaryLlm')).toMatchObject({ attempts: 2, fallbackUsed: false })
  })
})

describe('entitiesTool (LLM)', () => {
  it('parses the LLM CSV into meta.entities', async () => {
    router = installRouter([ENTITIES_REPLY])

    const result = await entitiesTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'entities')).toEqual([
      { index: 1, name: 'Sir Aldric' },
      { index: 2, name: 'Thornhaven' },
      { index: 3, name: 'Darkwood' },
      { index: 4, name: 'The Duke' },
    ])
    expect(getVariable(result, 'entitiesLlm')).toMatchObject({ attempts: 1, fallbackUsed: false })
  })

  it('accepts a bare name list without an index column', async () => {
    router = installRouter(['name\nAldric\nThornhaven'])

    const result = await entitiesTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'entities')).toEqual([
      { index: 1, name: 'Aldric' },
      { index: 2, name: 'Thornhaven' },
    ])
  })

  it('retries when the answer invents entities that are not in the chapter', async () => {
    router = installRouter(['index,name\n1,Elon Musk\n2,Mars', ENTITIES_REPLY])

    const result = await entitiesTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'entities')).toHaveLength(4)
    expect(getVariable(result, 'entitiesLlm')).toMatchObject({ attempts: 2 })
    expect(router.lastPrompt()).toContain('none of the entities appear in the chapter')
  })

  it('drops hallucinated rows but keeps the grounded ones', async () => {
    router = installRouter(['index,name\n1,Sir Aldric\n2,Dragonborn'])

    const result = await entitiesTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'entities')).toEqual([{ index: 1, name: 'Sir Aldric' }])
  })

  it('falls back to the schema-doc Entities block without a router', async () => {
    router = UNAVAILABLE()
    const md = writeDoc(docWith({ entities: [{ index: 7, name: 'Dana' }] }))

    const result = await entitiesTool.invoke(envelopeOf(md), toolContext())

    expect(getVariable(result, 'entities')).toEqual([{ index: 7, name: 'Dana' }])
    expect(getVariable(result, 'entitiesLlm')).toMatchObject({ attempts: 3, fallbackUsed: true })
  })

  it('falls back to the default entity when nothing is available', async () => {
    router = UNAVAILABLE()

    const result = await entitiesTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'entities')).toEqual([{ index: 1, name: 'chapter' }])
  })

  it('processes batched envelopes', async () => {
    router = installRouter([ENTITIES_REPLY, 'index,name\n1,Darkwood\n2,Aldric'])
    const env = createExchange(CHAPTER, {
      id: 'ex-test',
      meta: {},
      variables: [],
      items: [CHAPTER, CHAPTER_TWO],
    })

    const result = await entitiesTool.invoke(env, toolContext())

    expect(getVariable(result, 'entities')).toHaveLength(4)
    expect(getVariable(result, 'entitiesByItem')).toEqual([
      [
        { index: 1, name: 'Sir Aldric' },
        { index: 2, name: 'Thornhaven' },
        { index: 3, name: 'Darkwood' },
        { index: 4, name: 'The Duke' },
      ],
      [
        { index: 1, name: 'Darkwood' },
        { index: 2, name: 'Aldric' },
      ],
    ])
    expect(getVariable(result, 'entitiesLlm')).toMatchObject({ attempts: 2 })
  })
})

describe('schemaTool (LLM)', () => {
  it('unwraps the mermaid block into meta.schema', async () => {
    router = installRouter([SCHEMA_REPLY])

    const result = await schemaTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'schema')).toBe(
      'graph TD\n    Thornhaven --> Road\n    Road --> Darkwood\n    Aldric --> Tribunal',
    )
    expect(getVariable(result, 'schemaLlm')).toMatchObject({ attempts: 1, fallbackUsed: false })
  })

  it('retries when the answer is not a diagram', async () => {
    router = installRouter(['This chapter is about a road.', SCHEMA_REPLY])

    const result = await schemaTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(String(getVariable(result, 'schema')).startsWith('graph TD')).toBe(true)
    expect(getVariable(result, 'schemaLlm')).toMatchObject({ attempts: 2 })
    expect(router.lastPrompt()).toContain('mermaid type declaration')
  })

  it('retries when the diagram has no edges', async () => {
    router = installRouter(['graph TD\n    Aldric\n    Thornhaven', SCHEMA_REPLY])

    const result = await schemaTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'schemaLlm')).toMatchObject({ attempts: 2 })
    expect(router.lastPrompt()).toContain('no edges')
  })

  it('falls back to the schema-doc Schema block without a router', async () => {
    router = UNAVAILABLE()
    const md = writeDoc(docWith({ schema: 'graph LR\n    A --> B' }))

    const result = await schemaTool.invoke(envelopeOf(md), toolContext())

    expect(getVariable(result, 'schema')).toBe('graph LR\n    A --> B')
  })

  it('generates a default graph from the title when nothing is available', async () => {
    router = UNAVAILABLE()
    const md = writeDoc(
      docWith({ title: 'Chapter 5: The Finale', summary: 'The end.', schema: undefined }),
    )

    const result = await schemaTool.invoke(envelopeOf(md), toolContext())

    expect(getVariable(result, 'schema')).toBe('graph TD\n    The Finale --> Next')
  })

  it('processes batched envelopes', async () => {
    router = installRouter([SCHEMA_REPLY, 'graph TD\n    Archer --> Aldric'])
    const env = createExchange(CHAPTER, {
      id: 'ex-test',
      meta: {},
      variables: [],
      items: [CHAPTER, CHAPTER_TWO],
    })

    const result = await schemaTool.invoke(env, toolContext())

    expect(getVariable(result, 'schema')).toContain('Thornhaven --> Road')
    expect(getVariable(result, 'schemaByItem')).toEqual([
      'graph TD\n    Thornhaven --> Road\n    Road --> Darkwood\n    Aldric --> Tribunal',
      'graph TD\n    Archer --> Aldric',
    ])
  })
})

describe('metadataTool (LLM)', () => {
  const truth = metadataGroundTruth(exchangeOf(''), readChapter(CHAPTER), CHAPTER)

  function tableRow(values: {
    chapter: number
    wordCount: number
    tokenCount: number
    charLength: number
  }) {
    return [
      '| chapter | wordCount | tokenCount | charLength |',
      '|---|---|---|---|',
      `| ${values.chapter} | ${values.wordCount} | ${values.tokenCount} | ${values.charLength} |`,
    ].join('\n')
  }

  it('accepts the measured values echoed back as a table', async () => {
    router = installRouter([tableRow(truth)])

    const result = await metadataTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'metadata')).toEqual(truth)
    expect(getVariable(result, 'metadataLlm')).toMatchObject({ attempts: 1, fallbackUsed: false })
  })

  it('feeds the measured values into the prompt', async () => {
    router = installRouter([tableRow(truth)])

    await metadataTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(router.lastPrompt()).toContain(`charLength=${truth.charLength}`)
    expect(router.lastPrompt()).toContain(`wordCount=${truth.wordCount}`)
  })

  it('retries when the model rewrites the counts', async () => {
    router = installRouter([tableRow({ ...truth, wordCount: 999 }), tableRow(truth)])

    const result = await metadataTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(getVariable(result, 'metadata')).toEqual(truth)
    expect(getVariable(result, 'metadataLlm')).toMatchObject({ attempts: 2 })
    expect(router.lastPrompt()).toContain(`wordCount must be ${truth.wordCount}, you wrote 999`)
  })

  it('uses run meta as the ground truth', async () => {
    router = installRouter([
      tableRow({ chapter: 3, wordCount: 12, tokenCount: 99, charLength: 260 }),
    ])

    const result = await metadataTool.invoke(
      exchangeOf(CHAPTER, { chapterNum: 3, wordCount: 12, tokenCount: 99, charLength: 260 }),
      toolContext(),
    )

    expect(getVariable(result, 'metadata')).toEqual({
      chapter: 3,
      wordCount: 12,
      tokenCount: 99,
      charLength: 260,
    })
  })

  it('falls back to the parsed table without a router', async () => {
    router = UNAVAILABLE()
    const md = writeDoc(docWith({}))

    const result = await metadataTool.invoke(envelopeOf(md), toolContext())

    expect(getVariable(result, 'metadata')).toEqual({
      chapter: 1,
      wordCount: 40,
      tokenCount: 55,
      charLength: 260,
    })
    expect(getVariable(result, 'metadataLlm')).toMatchObject({ attempts: 3, fallbackUsed: true })
  })

  it('processes batched envelopes', async () => {
    const second = metadataGroundTruth(exchangeOf(''), readChapter(CHAPTER_TWO), CHAPTER_TWO)
    router = installRouter([tableRow(truth), tableRow(second)])
    const env = exchangeOf(CHAPTER, {}, [CHAPTER, CHAPTER_TWO])

    const result = await metadataTool.invoke(env, toolContext())

    expect(getVariable(result, 'metadata')).toEqual(truth)
    expect(getVariable(result, 'metadataByItem')).toEqual([truth, second])
  })
})

describe('vocabularyTool (LLM)', () => {
  it('stores new terms and accumulates known words', async () => {
    router = installRouter([VOCABULARY_REPLY])

    const result = await vocabularyTool.invoke(
      exchangeOf(CHAPTER, { knownWords: ['aldric'] }),
      toolContext(),
    )

    expect(getVariable(result, 'vocabulary')).toEqual(['thornhaven', 'darkwood', 'tribunal'])
    expect(getVariable(result, 'knownWords')).toEqual([
      'aldric',
      'thornhaven',
      'darkwood',
      'tribunal',
    ])
    expect(getVariable(result, 'vocabularyLlm')).toMatchObject({ attempts: 1, fallbackUsed: false })
  })

  it('retries when the model invents terms', async () => {
    router = installRouter(['word\ndragon\ncastle\nwizard\nsword', VOCABULARY_REPLY])

    const result = await vocabularyTool.invoke(
      createExchange(CHAPTER, { id: 'ex-test', meta: {}, variables: [] }),
      toolContext(),
    )

    expect(getVariable(result, 'vocabulary')).toContain('thornhaven')
    expect(getVariable(result, 'vocabularyLlm')).toMatchObject({ attempts: 2 })
    expect(router.lastPrompt()).toContain('you invented terms')
  })

  it('caps the term list at the configured limit', async () => {
    router = installRouter([VOCABULARY_REPLY])

    const result = await createVocabularyTool({ limit: 2 }).invoke(
      createExchange(CHAPTER, { id: 'ex-test', meta: {}, variables: [] }),
      toolContext(),
    )

    expect(getVariable(result, 'vocabulary')).toEqual(['aldric', 'thornhaven'])
  })

  it('reads the limit from meta', async () => {
    router = installRouter([VOCABULARY_REPLY])

    const result = await vocabularyTool.invoke(
      exchangeOf(CHAPTER, { vocabularyLimit: 1 }),
      toolContext(),
    )

    expect(getVariable(result, 'vocabulary')).toEqual(['aldric'])
  })

  it('falls back to summary words without a router, deduplicating known words', async () => {
    router = UNAVAILABLE()
    const md = writeDoc(docWith({ summary: 'Apple apple BANANA a b cat!' }))

    const result = await vocabularyTool.invoke(
      exchangeOf(md, { knownWords: ['apple'] }),
      toolContext(),
    )

    expect(getVariable(result, 'vocabulary')).toEqual(['banana', 'cat'])
    expect(getVariable(result, 'knownWords')).toEqual(['apple', 'banana', 'cat'])
    expect(getVariable(result, 'vocabularyLlm')).toMatchObject({ attempts: 3, fallbackUsed: true })
  })

  it('processes batched envelopes and carries known words across items', async () => {
    router = installRouter([VOCABULARY_REPLY, 'word\naldric\narcher\nmare'])
    const env = exchangeOf(CHAPTER, { knownWords: [] }, [CHAPTER, CHAPTER_TWO])

    const result = await vocabularyTool.invoke(env, toolContext())

    expect(getVariable(result, 'vocabulary')).toEqual([
      'aldric',
      'thornhaven',
      'darkwood',
      'tribunal',
    ])
    expect(getVariable(result, 'vocabularyByItem')).toEqual([
      ['aldric', 'thornhaven', 'darkwood', 'tribunal'],
      ['archer', 'mare'],
    ])
    expect(getVariable(result, 'knownWords')).toContain('archer')
  })
})

describe('schema-doc pipeline shape', () => {
  it('writes a schema-doc from LLM-produced meta sections', async () => {
    router = installRouter([SUMMARY_REPLY, ENTITIES_REPLY, SCHEMA_REPLY])

    let env: Exchange<string> = exchangeOf(CHAPTER, { chapterNum: 1 })
    env = await summaryTool.invoke(env, toolContext())
    env = await entitiesTool.invoke(env, toolContext())
    env = await schemaTool.invoke(env, toolContext())
    const written = await schemaDocWriter.invoke(env, toolContext())

    const md = String(itemOf(written))
    expect(md).toContain('## Summary')
    expect(md).toContain(SUMMARY_REPLY)
    expect(md).toContain('index,name')
    expect(md).toContain('Sir Aldric')
    expect(md).toContain('```mermaid')
    expect(readDoc(md).entities).toHaveLength(4)
    expect(getVariable(written, 'mdOutputs')).toMatchObject([
      { subdir: 'schema', filename: 'chapter1.schema.md' },
    ])
  })
})

describe('word counting helper', () => {
  it('counts whitespace-separated words for the metadata ground truth', () => {
    expect(countWords('one two  three')).toBe(3)
    expect(countWords('')).toBe(0)
  })
})
