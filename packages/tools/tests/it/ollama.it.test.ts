import { type ToolContext, createExchange, getVariable, itemOf, toExchange } from '@mt/core'
import { describe, expect, it } from 'vitest'
import {
  OLLAMA_BASE_URL,
  OLLAMA_MODEL,
  ollamaHealth,
  ollamaTool,
} from '../../src/core/ollama-tool.js'

/**
 * GPU integration test: the real remote ollama server, no mocks.
 * Run with `pnpm test:gpu` — excluded from `pnpm test` (see `vitest.config.ts`).
 * An unreachable server is a **failure with a clear message**, never a silent skip:
 * `pnpm test:gpu` is part of merge acceptance (docs/change-workflow.md), so the gate result
 * must be visible in the report.
 */

/** Minimal ctx: no layer above env, so `MT_OLLAMA_URL` / `MT_OLLAMA_MODEL` still apply. */
const ctx = {} as unknown as ToolContext

/** Same endpoint the gate resolves: provider env var wins over the preset default. */
const baseUrl = process.env.MT_OLLAMA_URL ?? OLLAMA_BASE_URL

const gateHint =
  'The ollama server (set MT_OLLAMA_URL to the GPU server) must be up to run `pnpm test:gpu`. ' +
  'Report this failure — do not skip the GPU gate and do not merge without it.'

function unreachable(root: string, error?: string): Error {
  const detail = error ?? 'health check failed'
  return new Error(
    `GPU server unreachable at ${root} (default ${OLLAMA_BASE_URL}): ${detail}. ${gateHint}`,
  )
}

describe('ollama GPU integration', () => {
  it('answers the native health check', async () => {
    const health = await ollamaHealth(baseUrl)
    if (!health.ok) throw unreachable(health.baseUrl, health.error)
    expect(health.version).toMatch(/^\d+\./)
  })

  it('completes one short chat on the GPU model', async () => {
    const health = await ollamaHealth(baseUrl)
    if (!health.ok) throw unreachable(health.baseUrl, health.error)

    const started = Date.now()
    let content: string
    let model: string
    let completionTokens: number
    try {
      const out = await ollamaTool.invoke(
        toExchange({
          id: 'ex-test',
          item: { prompt: 'Reply with exactly: GPU OK', temperature: 0, maxTokens: 256 },
          meta: {},
        }),
        ctx,
      )
      content = itemOf(out).content
      model = itemOf(out).model
      completionTokens = itemOf(out).completionTokens
      expect(getVariable(out, 'ollama')).toBe(true)
    } catch (err) {
      throw new Error(
        `Chat completion failed against ${health.baseUrl} (model ${OLLAMA_MODEL}, ` +
          `${Date.now() - started}ms): ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      )
    }

    expect(content.trim()).not.toBe('')
    expect(model).not.toBe('')
    expect(completionTokens).toBeGreaterThan(0)
    // The globalSetup warmup keeps the model in VRAM; a chat must stay well under the cold-load
    // time (~80 s on borispc3). Config testTimeout is the hard ceiling.
    expect(Date.now() - started).toBeLessThan(120_000)
  })
})
