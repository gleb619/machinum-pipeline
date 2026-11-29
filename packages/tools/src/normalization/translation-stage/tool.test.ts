import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExchange } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import type { ChatCompletionInput, ChatCompletionOutput } from '../../core/openrouter-tool.js'
import { PRIOR_TERMS_HEADER } from '../glossary-index.js'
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

function ctxFor(chaptersDir: string, env: Record<string, string>): ToolContext {
  return {
    run: {
      global: { env, settings: {}, project: { name: 'test', root: chaptersDir } },
      logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
    },
  } as unknown as ToolContext
}

/** The system prompt one chapter-body request actually sends through its `call` slot. */
async function capturedSystemPrompt(env: Record<string, string>): Promise<string> {
  const chaptersDir = fixture()
  const prompts: string[] = []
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
    chaptersDir,
    call,
    priorTerms: true,
    slots: ['priorTerms'],
    blockLines: 1,
    concurrency: 1,
    maxTokens: 512,
    log: false,
  })
  const exchange = createExchange<{ text: string }>(
    { text: '# Chapter 10\n\nNadia walked in.' },
    { meta: { chapterNum: 10 } },
  )
  await tool.invoke(exchange, ctxFor(chaptersDir, env))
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
