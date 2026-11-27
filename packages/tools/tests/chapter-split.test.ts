import { getVariable } from '@mt/core'
import { describe, expect, it } from 'vitest'
import {
  VAR_CHAPTER_PARTS,
  createChapterPartSplitter,
  splitChapterToParts,
} from '../src/normalization/chapter-split.js'
import type { ChapterPart } from '../src/normalization/chapter-split.js'
import { ctx, ctxWith } from './chapter-stage-helpers.js'

const CHAPTER = (paragraphs: string[]) => `# Chapter 1: Start\n\n${paragraphs.join('\n\n')}\n`

describe('splitChapterToParts', () => {
  it('passes a chapter below the ceiling through as a single lossless part', () => {
    const md = CHAPTER(['Short body.'])
    expect(splitChapterToParts(md, 10000)).toEqual([md])
  })

  it('is lossless: the parts rejoin into the source byte-identically', () => {
    const md = '# Chapter 1: Start\n\nalpha text\n\n\n\nbeta text\nsingle newline\ngamma text\n'
    for (const ceiling of [10, 25, 10000]) {
      expect(splitChapterToParts(md, ceiling).join('')).toBe(md)
    }
  })

  it('splits at paragraph boundaries so every part fits the ceiling', () => {
    const paragraphs = ['alpha text', 'beta text', 'gamma text', 'delta text', 'epsilon text']
    const parts = splitChapterToParts(CHAPTER(paragraphs), 30)
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts.slice(1)) {
      expect(part.length).toBeLessThanOrEqual(30)
      // paragraph-aligned: a body part reproduces whole source paragraphs
      for (const line of part.split('\n')) {
        if (line.trim() === '') continue
        expect(paragraphs).toContain(line)
      }
    }
    expect(parts.join('')).toContain('alpha text')
    expect(parts.join('')).toContain('epsilon text')
  })

  it('keeps the original heading on part 0 only', () => {
    const parts = splitChapterToParts(CHAPTER(['one body', 'two body', 'three body']), 20)
    expect(parts[0]).toMatch(/^# Chapter 1: Start/)
    for (const part of parts.slice(1)) {
      expect(part).not.toMatch(/^#/)
    }
  })

  it('hard-splits a single paragraph over the ceiling at line boundaries', () => {
    const big = ['first line of a big paragraph', 'second line of a big paragraph']
    const parts = splitChapterToParts(CHAPTER(big), 40)
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(40)
    }
    expect(parts.join('')).toContain('second line of a big paragraph')
  })

  it('hard-splits a single line over the ceiling at the ceiling', () => {
    const md = `# T\n\n${'x'.repeat(95)}\n`
    const parts = splitChapterToParts(md, 40)
    expect(parts.join('')).toBe(md)
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(40)
    }
  })

  it('rejects a non-positive ceiling', () => {
    expect(() => splitChapterToParts('x', 0)).toThrow(/partChars/)
    expect(() => splitChapterToParts('x', 1.5)).toThrow(/partChars/)
  })
})

describe('createChapterPartSplitter', () => {
  const invoke = (text: string, partChars: number, meta: Record<string, unknown> = {}) =>
    createChapterPartSplitter({ partChars }).invoke(
      { id: 'ex-test', variables: [], item: text, meta },
      ctx,
    )

  it('emits parts with chapterNum/partIndex/partCount meta and the parts variable', async () => {
    const md = CHAPTER(['alpha text', 'beta text', 'gamma text'])
    const out = await invoke(md, 25, { chapterNum: 7 })
    const parts = getVariable<ChapterPart[]>(out, VAR_CHAPTER_PARTS) ?? []
    expect(out.meta.chapterNum).toBe(7)
    expect(out.meta.partIndex).toBe(0)
    expect(out.meta.partCount).toBe(parts.length)
    expect(out.items).toHaveLength(parts.length)
    expect(out.item).toBe((out.items as string[])[0])
    parts.forEach((part, index) => {
      expect(part.chapterNum).toBe(7)
      expect(part.partIndex).toBe(index)
      expect(part.partCount).toBe(parts.length)
      expect(part.text).toBe((out.items as string[])[index])
    })
  })

  it('single-part chapter: one item, partCount 1', async () => {
    const out = await invoke(CHAPTER(['tiny']), 10000, { chapterNum: 1 })
    expect(out.items).toHaveLength(1)
    expect(out.meta.partCount).toBe(1)
  })

  it('resolves partChars from translate.budget.* settings when the option is absent', async () => {
    const budgetCtx = ctxWith({
      settings: {
        'translate.budget.maxChars': 30,
        'translate.budget.thinkReserve': 1,
        'translate.budget.slotsReserve': 1,
        'translate.budget.outputReserve': 1,
      },
    })
    const md = CHAPTER(['alpha text', 'beta text', 'gamma text'])
    const out = await createChapterPartSplitter({}).invoke(
      { id: 'ex-test', variables: [], item: md, meta: { chapterNum: 2 } },
      budgetCtx,
    )
    const parts = getVariable<ChapterPart[]>(out, VAR_CHAPTER_PARTS) ?? []
    // chunkChars = 30 - 1 - 1 - 1 = 27: the three paragraphs (10+2+9+2+10 = 33) cannot share one part
    expect(parts.length).toBeGreaterThan(1)
    expect(out.meta.partCount).toBe(parts.length)
  })

  it('throws on an invalid partChars', async () => {
    await expect(invoke('x', 0)).rejects.toThrow(/partChars/)
    await expect(
      createChapterPartSplitter({ partChars: 0 }).invoke(
        { id: 'ex-test', variables: [], item: 'x', meta: {} },
        ctx,
      ),
    ).rejects.toThrow(/partChars/)
  })
})
