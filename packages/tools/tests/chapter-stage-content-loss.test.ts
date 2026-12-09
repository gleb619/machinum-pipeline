import { describe, expect, it } from 'vitest'

import { translateTaggedChapter } from '../src/normalization/translation-stage.js'
import type { TranslateChapterStats } from '../src/normalization/translation-stage.js'
import { ContentLossError } from '../src/normalization/translation-stage/lines.js'
import { xmlReply } from './chapter-stage-helpers.js'

const glossary = { terms: [] }

const SOURCE_253 =
  'The old lighthouse keeper climbed the spiral stairs before dusk while gulls cried over the grey water. He carried a brass lantern that flickered whenever the cold wind pushed through the narrow salt-stained windows of the tall grey tower by the old sea.'

const FULL_RU =
  'Старый смотритель маяка поднимался по винтовой лестнице перед закатом, пока чайки кричали над серой водой. Он нёс медный фонарь, который мерцал всякий раз, когда холодный ветер врывался в узкие окна старой башни у моря.'

const TRUNCATED_RU =
  'Старый смотритель маяка поднимался по винтовой лестнице перед закатом, пока чайки кричали над серой водой. Он нёс ме'

describe('block translation content loss', () => {
  it('re-asks a truncated block entry per line and keeps the full text', async () => {
    let lineCalls = 0
    let stats: TranslateChapterStats | undefined
    const ru = await translateTaggedChapter(SOURCE_253, {
      glossary,
      summary: '',
      titleRu: 'Глава 12',
      chapter: 12,
      concurrency: 1,
      blockLines: 6,
      ask: async () => {
        lineCalls += 1
        return FULL_RU
      },
      askRaw: async () => xmlReply([TRUNCATED_RU]),
      onStats: (s) => {
        stats = s
      },
    })
    expect(lineCalls).toBe(1)
    expect(ru).toBe(FULL_RU)
    expect(stats).toEqual({ lines: 1, calls: 2, cacheHits: 0, fallbackLines: 1 })
  })

  it('rejects with ContentLossError when the per-line re-ask is also short', async () => {
    const error = await translateTaggedChapter(SOURCE_253, {
      glossary,
      summary: '',
      titleRu: 'Глава 12',
      chapter: 12,
      concurrency: 1,
      blockLines: 6,
      ask: async () => TRUNCATED_RU,
      askRaw: async () => xmlReply([TRUNCATED_RU]),
    }).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(ContentLossError)
    expect((error as Error).message).toBe(
      'chapter 12 line 1: content loss after re-ask (source 253 chars, translated 116 chars, ratio 0.46)',
    )
  })

  it('leaves a short source unflagged even when the ratio is low', async () => {
    let stats: TranslateChapterStats | undefined
    const ru = await translateTaggedChapter('The cat sat on the old mat.', {
      glossary,
      summary: '',
      titleRu: 'Глава 12',
      concurrency: 1,
      blockLines: 6,
      ask: async () => {
        throw new Error('unexpected per-line request')
      },
      askRaw: async () => xmlReply(['Кот спит на юге']),
      onStats: (s) => {
        stats = s
      },
    })
    expect(ru).toBe('Кот спит на юге')
    expect(stats).toEqual({ lines: 1, calls: 1, cacheHits: 0, fallbackLines: 0 })
  })

  it('leaves a source whose translation kept enough content unflagged', async () => {
    let stats: TranslateChapterStats | undefined
    const source =
      'The old lighthouse keeper climbed the spiral stairs before dusk while gulls cried over the grey water. He carried a brass lantern.'
    const translated =
      'Старый смотритель маяка поднимался по винтовой лестнице перед закатом, пока чайки кричали над серой.'
    const ru = await translateTaggedChapter(source, {
      glossary,
      summary: '',
      titleRu: 'Глава 12',
      concurrency: 1,
      blockLines: 6,
      ask: async () => {
        throw new Error('unexpected per-line request')
      },
      askRaw: async () => xmlReply([translated]),
      onStats: (s) => {
        stats = s
      },
    })
    expect(ru).toBe(translated)
    expect(stats).toEqual({ lines: 1, calls: 1, cacheHits: 0, fallbackLines: 0 })
  })
})
