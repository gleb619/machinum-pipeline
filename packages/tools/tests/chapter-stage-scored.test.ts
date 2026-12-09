import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExchange, variable } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'

import { buildScoredCandidateCall } from '../src/normalization/scored-stage.js'
import { createChapterBodyTranslator } from '../src/normalization/translation-stage.js'
import { chaptersDir, ctx, ctxWith, noop, xmlReply } from './chapter-stage-helpers.js'

describe('block translation', () => {
  function scoredCtx(logs: string[]): ToolContext {
    return {
      run: {
        runId: 'run-scored',
        pipelineId: 'pipeline-scored',
        global: {
          project: { root: mkdtempSync(join(tmpdir(), 'mt-scored-')) },
          settings: {},
          env: {},
        },
        logger: {
          info: (message: string) => logs.push(message),
          warn: (message: string) => logs.push(message),
          error: noop,
          debug: noop,
        },
      },
      step: { stepId: 'step-1' },
    } as unknown as ToolContext
  }

  const scoredEnv = (chapters: string[]) => ({
    ...createExchange({ text: '# Глава 1' }, { variables: [variable('chapters', chapters)] }),
    items: [{ text: '# Глава 1' }],
  })

  it('is inert by default and runs two candidates only when scored is on', async () => {
    const dir = chaptersDir()
    const chapter = '# Chapter 1\n\nA line.\nB line.'
    let calls = 0
    const call = (async (_input: { messages: Array<{ content: string }> }) => {
      calls += 1
      return {
        content: xmlReply(['Первая строка.', 'Вторая строка.']),
        model: 'm',
        tokens: 5,
        promptTokens: 3,
        completionTokens: 2,
      }
    }) as never

    const plain = createChapterBodyTranslator({ call, chaptersDir: dir, log: false, blockLines: 2 })
    await plain.invoke(scoredEnv([chapter]), ctx)
    expect(calls).toBe(1)

    const logs: string[] = []
    const scored = createChapterBodyTranslator({
      call,
      chaptersDir: dir,
      log: false,
      blockLines: 2,
      scored: true,
    })
    const out = await scored.invoke(scoredEnv([chapter]), scoredCtx(logs))
    expect(calls).toBe(3)
    expect(out.items?.[0]?.ru).toBe('# Глава 1\n\nПервая строка.\nВторая строка.')
    expect(
      logs.some((line) => line.startsWith('[scored]') && line.includes('winner=primary')),
    ).toBe(true)
  })

  it('MT_SCORED=1 enables the fan-out and every candidate failure falls back to one call', async () => {
    const dir = chaptersDir()
    let calls = 0
    const failing = (async () => {
      calls += 1
      throw new Error('candidate offline')
    }) as never
    const logs: string[] = []
    const body = createChapterBodyTranslator({
      call: failing,
      chaptersDir: dir,
      log: false,
      blockLines: 2,
    })
    const ctxWithScored = {
      ...scoredCtx(logs),
      run: {
        ...scoredCtx(logs).run,
        global: { ...scoredCtx(logs).run.global, env: { MT_SCORED: '1' } },
      },
    } as unknown as ToolContext

    await expect(
      body.invoke(scoredEnv(['# Chapter 1\n\nA line.\nB line.']), ctxWithScored),
    ).rejects.toThrow('candidate offline')
    // 2 fan-out attempts + today's single-candidate retry path (which retries the block)
    expect(calls).toBeGreaterThanOrEqual(3)
    expect(logs.some((line) => line.startsWith('[scored]') && line.includes('winner=none'))).toBe(
      true,
    )
  })

  it('a scored candidate forwards MT_LLM_REASONING_EFFORT to the provider request', async () => {
    const originalFetch = globalThis.fetch
    const seen: Array<{ url: string; body: Record<string, unknown> }> = []
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), body: JSON.parse(String(init.body)) })
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
          model: 'machinum:4b',
          usage: { total_tokens: 3, prompt_tokens: 2, completion_tokens: 1 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch
    try {
      const candidateCtx = ctxWith({
        project: { root: mkdtempSync(join(tmpdir(), 'mt-scored-candidate-')) },
        settings: {},
        env: { MT_LLM_REASONING_EFFORT: 'none' },
      })
      const call = buildScoredCandidateCall(
        {
          id: 'ollama/machinum:4b',
          provider: 'ollama',
          model: 'machinum:4b',
          baseUrl: 'http://gpu:7869/v1',
        },
        async () => {
          throw new Error('base call must not run for an explicit candidate')
        },
        candidateCtx,
      )
      const out = await call(
        { messages: [{ role: 'user', content: 'hello' }], maxTokens: 32 },
        candidateCtx,
      )
      expect(out.content).toBe('ok')
      expect(seen[0]?.url).toBe('http://gpu:7869/v1/chat/completions')
      expect(seen[0]?.body.reasoning_effort).toBe('none')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
