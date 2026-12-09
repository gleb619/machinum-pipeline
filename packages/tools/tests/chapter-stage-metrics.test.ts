import { createExchange, variable } from '@mt/core'
import type { MetricsEvent, ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { createChapterBodyTranslator } from '../src/normalization/translation-stage.js'
import { chaptersDir } from './chapter-stage-helpers.js'

function ctxWithMetrics(events: MetricsEvent[]): ToolContext {
  return {
    run: {
      runId: 'run-1',
      pipelineId: 'pipe',
      metrics: {
        runId: 'run-1',
        record: (event: MetricsEvent) => events.push(event),
        close: async () => {},
      },
      global: { settings: {}, env: {} },
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    },
  } as unknown as ToolContext
}

describe('chapter body translator metrics', () => {
  it('reports sent requests and memo hits for the translate stage path', async () => {
    const dir = chaptersDir()
    const call = async () => ({
      content: 'Переведённая строка.',
      model: 'm',
      tokens: 0,
      promptTokens: 0,
      completionTokens: 0,
    })
    const body = createChapterBodyTranslator({ call: call as never, chaptersDir: dir, log: false })

    const envelope = {
      ...createExchange(
        { text: '# Глава 1' },
        { variables: [variable('chapters', ['# Chapter 1\n\nA line.\nB line.'])] },
      ),
      items: [{ text: '# Глава 1' }],
    }

    const events: MetricsEvent[] = []
    const ctx = ctxWithMetrics(events)
    await body.invoke(envelope, ctx)
    // The memo survives the invoke: the same chapter re-translates from it.
    await body.invoke(envelope, ctx)

    const usage = events.filter((event) => event.stepType === 'usage')
    expect(usage).toHaveLength(2)
    expect(usage[0]).toMatchObject({
      stagePath: ['chapter-body-translator'],
      llmCalls: 2,
      llmCacheHits: 0,
    })
    expect(usage[1]).toMatchObject({
      stagePath: ['chapter-body-translator'],
      llmCalls: 0,
      llmCacheHits: 2,
    })
  })
})
