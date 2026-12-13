import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExchange } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import type { ChatCompletionInput, ChatCompletionOutput } from '../../core/openrouter-tool.js'
import { PRIOR_TERMS_HEADER } from '../glossary-index.js'
import type { TranslateSlot } from './slots.js'
import { createChapterBodyTranslator } from './tool.js'

const tempDirs: string[] = []

/** Chapter dir with one prior term (`Nadia`, first seen in chapter 1). */
function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-prior-terms-prompt-'))
  tempDirs.push(dir)
  const term = {
    id: 'nadia',
    term: 'Nadia',
    type: 'character',
    ru: 'Надя',
    chapters: [1, 10],
    firstChapter: 1,
    count: 12,
    aliases: [],
  }
  writeFileSync(join(dir, 'glossary-index.json'), JSON.stringify({ terms: [term] }))
  writeFileSync(
    join(dir, 'glossary.json'),
    JSON.stringify({
      terms: [
        {
          id: 'nadia',
          term: 'Nadia',
          type: 'character',
          count: 12,
          firstChapter: 1,
          ru: 'Надя',
          aliases: [],
        },
      ],
    }),
  )
  return dir
}

/** Chapter dir pinning one glossary term and no glossary index: only the pin can render it. */
function glossaryOnlyFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-glossary-slot-'))
  tempDirs.push(dir)
  writeFileSync(
    join(dir, 'glossary.json'),
    JSON.stringify({
      terms: [
        {
          id: 'fiona-doyle',
          term: 'Fiona Doyle',
          type: 'character',
          count: 3,
          firstChapter: 1,
          ru: 'Файона Доул',
          aliases: [],
        },
      ],
    }),
  )
  return dir
}

/** Chapter dir with two pinned terms; a chapter that uses only one must log `terms=1`, not 2. */
function twoTermsFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-injected-terms-'))
  tempDirs.push(dir)
  writeFileSync(
    join(dir, 'glossary.json'),
    JSON.stringify({
      terms: [
        {
          id: 'fiona-doyle',
          term: 'Fiona Doyle',
          type: 'character',
          count: 3,
          firstChapter: 1,
          ru: 'Файона Доул',
          aliases: [],
        },
        {
          id: 'nadia',
          term: 'Nadia',
          type: 'character',
          count: 12,
          firstChapter: 1,
          ru: 'Надя',
          aliases: [],
        },
      ],
    }),
  )
  return dir
}

function ctxFor(
  chaptersDir: string,
  env: Record<string, string>,
  logs: string[] = [],
): ToolContext {
  return {
    run: {
      global: { env, settings: {}, project: { name: 'test', root: chaptersDir } },
      logger: {
        info: (message: string) => logs.push(message),
        debug: () => {},
        warn: () => {},
        error: () => {},
      },
    },
  } as unknown as ToolContext
}

interface CapturedChapter {
  /** System prompt of every request the tool sent, in request order. */
  prompts: string[]
  /** `[translate] …` log lines of the run. */
  logs: string[]
}

async function captureChapter(options: {
  chaptersDir: string
  env: Record<string, string>
  slots: TranslateSlot[]
  text: string
  chapterNum?: number
  log?: boolean
}): Promise<CapturedChapter> {
  const chapterNum = options.chapterNum ?? 10
  const prompts: string[] = []
  const logs: string[] = []
  const call = async (input: ChatCompletionInput): Promise<ChatCompletionOutput> => {
    prompts.push(input.systemPrompt ?? '')
    return {
      content: 'Надя вошла.',
      model: 'fake',
      tokens: 10,
      promptTokens: 100,
      completionTokens: 5,
    }
  }
  const tool = createChapterBodyTranslator({
    chaptersDir: options.chaptersDir,
    call,
    priorTerms: true,
    slots: options.slots,
    blockLines: 1,
    concurrency: 1,
    maxTokens: 512,
    log: options.log ?? false,
  })
  const exchange = createExchange<{ text: string }>(
    { text: options.text },
    { meta: { chapterNum } },
  )
  await tool.invoke(exchange, ctxFor(options.chaptersDir, options.env, logs))
  return { prompts, logs }
}

/** The system prompt one chapter-body request actually sends through its `call` slot. */
async function capturedSystemPrompt(env: Record<string, string>): Promise<string> {
  const { prompts } = await captureChapter({
    chaptersDir: fixture(),
    env,
    slots: ['priorTerms'],
    text: '# Chapter 10\n\nNadia walked in.',
  })
  expect(prompts).toHaveLength(1)
  return prompts[0] as string
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('chapter-body-translator priorTerms switch', () => {
  it('sends the rendered prior-terms block when MT_PRIOR_TERMS is enabled', async () => {
    const prompt = await capturedSystemPrompt({ MT_PRIOR_TERMS: '1' })
    expect(prompt).toContain(PRIOR_TERMS_HEADER)
    expect(prompt).toContain('Nadia → Надя')
  })

  it('sends no prior-terms block when MT_PRIOR_TERMS=0', async () => {
    const on = await capturedSystemPrompt({ MT_PRIOR_TERMS: '1' })
    const off = await capturedSystemPrompt({ MT_PRIOR_TERMS: '0' })
    expect(off).not.toContain(PRIOR_TERMS_HEADER)
    expect(off.length).toBeLessThan(on.length)
  })
})

describe('chapter-body-translator glossary pin', () => {
  it('pins a glossary term when only the priorTerms slot is selected', async () => {
    const { prompts, logs } = await captureChapter({
      chaptersDir: glossaryOnlyFixture(),
      env: {},
      slots: ['priorTerms'],
      text: '# Chapter 1\n\nFiona Doyle walked in.',
      chapterNum: 1,
      log: true,
    })
    expect(prompts[0]).toContain('Fiona Doyle = Файона Доул')
    expect(logs).toContain('[translate] chapter=1 terms=1')
    expect(logs).toContain('[translate] chapter=1 slots=none')
  })

  it('logs the injected term count, not the glossary pool size', async () => {
    const { logs } = await captureChapter({
      chaptersDir: twoTermsFixture(),
      env: {},
      slots: ['priorTerms'],
      text: '# Chapter 1\n\nFiona Doyle walked in.',
      chapterNum: 1,
      log: true,
    })
    expect(logs).toContain('[translate] chapter=1 terms=1')
    expect(logs).not.toContain('[translate] chapter=1 terms=2')
  })
})
