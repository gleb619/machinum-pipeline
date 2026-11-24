import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createExchange, variable } from '@mt/core'
import { describe, expect, it } from 'vitest'

import { PRIOR_TERMS_HEADER } from '../src/normalization/glossary-index.js'
import {
  createChapterBodyTranslator,
  resolveTranslateBodyConfig,
} from '../src/normalization/translation-stage.js'
import { CLEAN_ENV, chaptersDir, ctxWith, xmlReply } from './chapter-stage-helpers.js'

describe('resolveTranslateBodyConfig', () => {
  const cfgCtx = (settings: Record<string, unknown> = {}, env: Record<string, string> = {}) =>
    ctxWith({ settings, env: { ...CLEAN_ENV, ...env } })

  it('defaults to per-line translation with maxTokens 2048', () => {
    expect(resolveTranslateBodyConfig(cfgCtx())).toEqual({
      blockLines: 1,
      concurrency: 1,
      maxTokens: 2048,
      terms: undefined,
    })
  })

  it('tool options win over every layer', () => {
    const ctx = cfgCtx(
      {
        'translate.body.blockLines': 3,
        'translate.body.concurrency': 2,
        'translate.body.maxTokens': 1000,
        'translate.body.terms': 'off',
      },
      {
        MT_TRANSLATE_BLOCK_LINES: '5',
        MT_TRANSLATE_CONCURRENCY: '4',
        MT_TRANSLATE_MAX_TOKENS: '1500',
        MT_TRANSLATE_TERMS: 'on',
      },
    )
    expect(
      resolveTranslateBodyConfig(ctx, {
        blockLines: 7,
        concurrency: 6,
        maxTokens: 3000,
        terms: true,
      }),
    ).toEqual({ blockLines: 7, concurrency: 6, maxTokens: 3000, terms: true })
  })

  it('env overrides settings, settings apply when the env is unset', () => {
    const settings = {
      'translate.body.blockLines': '3',
      'translate.body.concurrency': 2,
    }
    expect(
      resolveTranslateBodyConfig(cfgCtx(settings, { MT_TRANSLATE_BLOCK_LINES: '5' })),
    ).toMatchObject({ blockLines: 5, concurrency: 2 })
    expect(resolveTranslateBodyConfig(cfgCtx(settings))).toMatchObject({
      blockLines: 3,
      concurrency: 2,
    })
  })

  it('derives maxTokens from blockLines and caps it', () => {
    expect(
      resolveTranslateBodyConfig(cfgCtx({}, { MT_TRANSLATE_BLOCK_LINES: '1' })).maxTokens,
    ).toBe(2048)
    expect(
      resolveTranslateBodyConfig(cfgCtx({}, { MT_TRANSLATE_BLOCK_LINES: '6' })).maxTokens,
    ).toBe(8192)
    expect(
      resolveTranslateBodyConfig(cfgCtx({ 'translate.body.maxTokens': '99999' })).maxTokens,
    ).toBe(8192)
    expect(resolveTranslateBodyConfig(cfgCtx(), { maxTokens: 20000 }).maxTokens).toBe(8192)
  })

  it('throws on an invalid settings value', () => {
    expect(() => resolveTranslateBodyConfig(cfgCtx({ 'translate.body.blockLines': 'x' }))).toThrow(
      /Invalid settings\.translate\.body\.blockLines: expected a positive integer/,
    )
    expect(() => resolveTranslateBodyConfig(cfgCtx({ 'translate.body.concurrency': 0 }))).toThrow(
      /Invalid settings\.translate\.body\.concurrency/,
    )
    expect(() => resolveTranslateBodyConfig(cfgCtx({ 'translate.body.terms': 'maybe' }))).toThrow(
      /Invalid settings\.translate\.body\.terms/,
    )
  })

  it('leaves terms undefined in block mode and honours explicit env values', () => {
    expect(
      resolveTranslateBodyConfig(cfgCtx({}, { MT_TRANSLATE_BLOCK_LINES: '6' })).terms,
    ).toBeUndefined()
    expect(
      resolveTranslateBodyConfig(
        cfgCtx({}, { MT_TRANSLATE_BLOCK_LINES: '6', MT_TRANSLATE_TERMS: 'on' }),
      ).terms,
    ).toBe(true)
    expect(resolveTranslateBodyConfig(cfgCtx({ 'translate.body.terms': 'off' })).terms).toBe(false)
    expect(resolveTranslateBodyConfig(cfgCtx({}, { MT_TRANSLATE_TERMS: 'maybe' })).terms).toBe(true)
  })

  it('settings blockLines selects block (xml) prompts in the tool', async () => {
    const dir = chaptersDir()
    const users: string[] = []
    const call = async (input: { messages: Array<{ content: string }> }) => {
      const user = input.messages[0]?.content ?? ''
      users.push(user)
      const n = [...user.matchAll(/<origin>/g)].length
      return {
        content: xmlReply(Array.from({ length: n }, (_, i) => `Строка ${i + 1}`)),
        model: 'm',
        tokens: 0,
        promptTokens: 0,
        completionTokens: 0,
      }
    }
    const body = createChapterBodyTranslator({
      call: call as never,
      chaptersDir: dir,
      log: false,
    })
    await body.invoke(
      {
        ...createExchange(
          { text: '# Глава 1' },
          {
            variables: [
              variable('chapters', ['# Chapter 1\n\nA line.\nB line.\nC line.\nD line.']),
            ],
          },
        ),
        items: [{ text: '# Глава 1' }],
      },
      ctxWith({ settings: { 'translate.body.blockLines': 3 }, env: CLEAN_ENV }),
    )
    expect(users).toHaveLength(2)
    for (const user of users) expect(user).toContain('<origin>')
  })

  it('priorTerms: true injects the index header and honours MT_PRIOR_TERMS=0', async () => {
    const dir = chaptersDir()
    writeFileSync(
      join(dir, 'glossary-index.json'),
      JSON.stringify({
        terms: [
          {
            id: 'arin',
            term: 'Arin',
            type: 'character',
            ru: 'Арин',
            chapters: [1],
            firstChapter: 1,
            count: 2,
            aliases: [],
          },
        ],
      }),
    )
    const systems: string[] = []
    const call = async (input: { systemPrompt: string }) => {
      systems.push(input.systemPrompt)
      return { content: 'Привет', model: 'm', tokens: 0, promptTokens: 0, completionTokens: 0 }
    }
    const render = (env: Record<string, string>) => {
      const body = createChapterBodyTranslator({
        call: call as never,
        chaptersDir: dir,
        log: false,
        priorTerms: true,
      })
      return body.invoke(
        {
          ...createExchange(
            { text: '# Глава 2' },
            { variables: [variable('chapters', ['# Chapter 2: Start\n\nHello there.'])] },
          ),
          items: [{ text: '# Глава 2' }],
        },
        ctxWith({ env: { ...CLEAN_ENV, ...env } }),
      )
    }
    await render({})
    expect(systems.join('\n')).toContain(PRIOR_TERMS_HEADER)
    systems.length = 0
    await render({ MT_PRIOR_TERMS: '0' })
    expect(systems.join('\n')).not.toContain(PRIOR_TERMS_HEADER)
  })
})
