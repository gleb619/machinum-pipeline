import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ToolContext } from '@mt/core'
import { describe, expect, it, vi } from 'vitest'
import { countTextTokens } from '../src/normalization/token-counter.js'
import {
  DEFAULT_CONTEXT_SLOTS,
  capTextTokens,
  resolveContextSlots,
  shrinkContextSlots,
} from '../src/normalization/translation-stage/context-slots.js'
import type { ResolvedContextSlot } from '../src/normalization/translation-stage/context-slots.js'
import {
  loadChapterEntities,
  renderEntityBlock,
  renderVocabBlock,
} from '../src/normalization/translation-stage/slots.js'

function testCtx() {
  return {
    run: {
      global: {},
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    },
  } as unknown as ToolContext
}

function slotDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-ctx-slots-'))
  mkdirSync(join(dir, 'schema'), { recursive: true })
  writeFileSync(join(dir, 'glossary.json'), JSON.stringify({ terms: [] }))
  writeFileSync(join(dir, 'schema', 'chapter1.summary.md'), '# T\n\n## Summary\n\nShort.\n')
  writeFileSync(
    join(dir, 'schema', 'chapter1.entities.json'),
    JSON.stringify({ entities: [{ name: 'Arin', kind: 'character' }] }),
  )
  writeFileSync(
    join(dir, 'schema', 'vocabulary.json'),
    JSON.stringify({ terms: [{ term: 'Arin', kind: 'proper', count: 2, chapters: [1] }] }),
  )
  return dir
}

describe('DEFAULT_CONTEXT_SLOTS', () => {
  it('covers every TranslateSlot in TRANSLATE_SLOTS order', async () => {
    const { TRANSLATE_SLOTS } = await import('../src/normalization/translation-stage/slots.js')
    expect(DEFAULT_CONTEXT_SLOTS.map((spec) => spec.name)).toEqual([...TRANSLATE_SLOTS])
    for (const spec of DEFAULT_CONTEXT_SLOTS) {
      expect(typeof spec.loader).toBe('function')
      expect(Number.isInteger(spec.priority)).toBe(true)
      expect(spec.maxTokens).toBeGreaterThan(0)
    }
  })

  it('renders present artefacts and skips absent ones silently', async () => {
    const dir = slotDir()
    const ctx = testCtx()
    const resolved = await resolveContextSlots({
      specs: DEFAULT_CONTEXT_SLOTS,
      selected: new Set(['summary', 'glossary', 'ner', 'vocab', 'priorTerms']),
      chaptersDir: dir,
      chapter: 1,
      ctx,
    })
    expect(resolved.map((block) => block.name)).toEqual(['summary', 'glossary', 'ner', 'vocab'])
    expect(resolved.find((block) => block.name === 'summary')?.text).toContain('Short.')
    expect(ctx.run.logger.warn).not.toHaveBeenCalled()
  })

  it('absent artefacts resolve to no blocks without warns (zero-slot mode)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mt-ctx-empty-'))
    mkdirSync(join(dir, 'schema'), { recursive: true })
    const ctx = testCtx()
    const resolved = await resolveContextSlots({
      specs: DEFAULT_CONTEXT_SLOTS,
      selected: new Set(['summary', 'glossary', 'ner', 'vocab']),
      chaptersDir: dir,
      chapter: 2,
      ctx,
    })
    expect(resolved).toEqual([])
    expect(ctx.run.logger.warn).not.toHaveBeenCalled()
  })
})

describe('loaders: silent skip and strict mode', () => {
  it('silent: absent artefact returns empty string without a warn', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mt-ctx-silent-'))
    const ctx = testCtx()
    expect(await loadChapterEntities(dir, 1, ctx, {}, { silent: true })).toBe('')
    expect(ctx.run.logger.warn).not.toHaveBeenCalled()
  })

  it('strict still throws even when silent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mt-ctx-strict-'))
    const ctx = testCtx()
    await expect(
      loadChapterEntities(dir, 1, ctx, { MT_TRANSLATE_SLOTS_STRICT: '1' }, { silent: true }),
    ).rejects.toThrow(/missing ner slot/)
    expect(ctx.run.logger.warn).not.toHaveBeenCalled()
  })
})

describe('capTextTokens', () => {
  it('keeps text within the token budget by dropping trailing words', () => {
    const text = 'one two three four five six seven eight nine ten'
    const capped = capTextTokens(text, 3)
    expect(countTextTokens(capped)).toBeLessThanOrEqual(3)
    expect(text.startsWith(capped)).toBe(true)
    expect(capTextTokens(text, countTextTokens(text))).toBe(text)
  })
})

describe('shrinkContextSlots', () => {
  const block = (name: string, priority: number, text: string, maxTokens = 4096) => ({
    name: name as ResolvedContextSlot['name'],
    text,
    priority,
    maxTokens,
  })

  it('returns blocks unchanged when they fit the budget', () => {
    const blocks = [block('summary', 1, 'a b c'), block('ner', 2, 'd e f')]
    expect(shrinkContextSlots(blocks, 100)).toEqual(blocks)
  })

  it('returns blocks unchanged when the budget is undefined', () => {
    const blocks = [block('summary', 1, 'word '.repeat(500))]
    expect(shrinkContextSlots(blocks, undefined)).toEqual(blocks)
  })

  it('shrinks the lowest-priority block first, drops it at its cap', () => {
    const big = 'word '.repeat(200).trim()
    const blocks = [block('summary', 1, big, 20), block('ner', 2, 'small block')]
    const shrunk = shrinkContextSlots(blocks, countTextTokens('small block') + 10)
    // priority 1 (summary) is shrunk first; still over budget -> dropped, ner survives
    expect(shrunk.map((b) => b.name)).toEqual(['ner'])
  })

  it('caps by tokens instead of dropping when the cap fits the budget', () => {
    const big = 'word '.repeat(200).trim()
    const blocks = [block('summary', 1, big, 10), block('ner', 2, 'tiny')]
    const budget = 10 + countTextTokens('tiny')
    const shrunk = shrinkContextSlots(blocks, budget)
    expect(shrunk).toHaveLength(2)
    expect(countTextTokens(shrunk[0]?.text ?? '')).toBeLessThanOrEqual(10)
  })
})

describe('renderers: token caps', () => {
  const entities = [
    { name: 'Arin', kind: 'character' },
    { name: 'Iron Keep of the Northern Vale', kind: 'place', aliases: ['The Keep'] },
    { name: 'Sera', kind: 'character' },
  ]

  it('renderEntityBlock drops lines past capTokens', () => {
    const full = renderEntityBlock(entities)
    const capped = renderEntityBlock(entities, 1500, 20)
    expect(capped.split('\n').length).toBeLessThan(full.split('\n').length)
    expect(countTextTokens(capped)).toBeLessThan(countTextTokens(full))
    expect(capped.startsWith('Named entities in this chapter')).toBe(true)
  })

  it('renderVocabBlock drops lines past capTokens', () => {
    const terms = [
      { term: 'Arin', kind: 'proper', count: 3, chapters: [1] },
      { term: 'kestrel', kind: 'term', count: 2, chapters: [1] },
    ]
    const full = renderVocabBlock(terms, 1)
    const capped = renderVocabBlock(terms, 1, 800, 12)
    expect(capped.split('\n').length).toBeLessThan(full.split('\n').length)
    expect(capped.startsWith('Recurring terms')).toBe(true)
  })
})
