import { describe, expect, it } from 'vitest'
import { loadBundledPrompt } from '../../core/bundled-prompts.js'
import {
  type LineJob,
  type TranslateChapterStats,
  type TranslateLinesOptions,
  translateLine,
} from './lines.js'

const baseOptions = (ask: TranslateLinesOptions['ask']): TranslateLinesOptions => ({
  glossary: { terms: [] },
  summary: '',
  titleRu: 'Глава 1',
  concurrency: 1,
  ask,
})

const stats = (): TranslateChapterStats => ({ lines: 1, calls: 0, fallbackLines: 0 })

describe('translateLine plain mode', () => {
  it('keeps a multi-line unit and its multi-line reply line for line', async () => {
    const job: LineJob = { index: 0, text: 'Hello there.\nGoodbye now.' }
    const ru = await translateLine(
      job,
      baseOptions(async () => 'Привет, мир.\nПока, друг.'),
      stats(),
    )
    expect(ru).toBe('Привет, мир.\nПока, друг.')
  })

  it('still joins a split reply for a single-line unit', async () => {
    const job: LineJob = { index: 0, text: 'Hello there, my old friend.' }
    const ru = await translateLine(
      job,
      baseOptions(async () => 'Привет, мой старый\nдруг.'),
      stats(),
    )
    expect(ru).toBe('Привет, мой старый друг.')
  })

  it('plain prompt blocks state the 1:1 rule instead of collapsing to ONE line', () => {
    for (const name of ['translate.output.plain', 'llm.format.plain']) {
      const block = loadBundledPrompt(name)
      expect(block).toContain('one output line per input line')
      expect(block).not.toMatch(/ONE line/)
    }
  })
})
