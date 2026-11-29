import { itemOf, parseChunks, toExchange } from '@mt/core'
import { describe, expect, it } from 'vitest'
import {
  createChapterPartSplitter,
  splitChapterFrontmatter,
  splitChapterToParts,
} from '../src/normalization/chapter-split.js'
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

describe('splitChapterFrontmatter', () => {
  it('keeps the frontmatter verbatim and excludes its --- fences from the body', () => {
    const md = '---\ntitle: Old\nnumber: 3\n---\n\n# Chapter 3: Start\n\nBody.\n'
    const { frontmatter, body } = splitChapterFrontmatter(md)
    expect(frontmatter).toBe('---\ntitle: Old\nnumber: 3\n---\n')
    expect(body).toBe('\n# Chapter 3: Start\n\nBody.\n')
  })

  it('returns the whole document as body when there is no frontmatter', () => {
    const md = '# Chapter 1: Start\n\nBody.\n'
    expect(splitChapterFrontmatter(md)).toEqual({ frontmatter: '', body: md })
  })
})

describe('createChapterPartSplitter', () => {
  const invoke = (text: string, partChars: number, meta: Record<string, unknown> = {}) =>
    createChapterPartSplitter({ partChars }).invoke(
      toExchange({ id: 'ex-test', item: text, meta }),
      ctx,
    )

  it('fixates a split chapter into --- separated chunks and keeps the H1 on chunk 0', async () => {
    const md = CHAPTER(['alpha text', 'beta text', 'gamma text'])
    const out = await invoke(md, 25, { chapterNum: 7 })
    const parts = parseChunks(itemOf(out) as string, '---')
    expect(parts.length).toBeGreaterThan(1)
    expect(itemOf(out)).toContain('\n\n---\n\n')
    expect(parts[0]).toMatch(/^# Chapter 1: Start/)
    for (const part of parts.slice(1)) expect(part).not.toMatch(/^#/)
    expect(out.meta.chapterNum).toBe(7)
    expect(out.meta.chunkCount).toBe(parts.length)
    expect(out.items).toBeUndefined()
  })

  it('is idempotent on a second run', async () => {
    const md = CHAPTER(['alpha text', 'beta text', 'gamma text'])
    const first = await invoke(md, 25, { chapterNum: 1 })
    const second = await createChapterPartSplitter({}).invoke(
      toExchange({ id: 'ex-test', item: itemOf(first) as string, meta: first.meta }),
      ctx,
    )
    expect(itemOf(second)).toBe(itemOf(first))
    expect(second.meta.chunkCount).toBe(first.meta.chunkCount)
  })

  it('reuses existing --- boundaries without re-splitting', async () => {
    const md = CHAPTER(['alpha text', 'beta text'])
    const first = await invoke(md, 10000, { chapterNum: 1 })
    expect(first.meta.chunkCount).toBe(1)
    const fixated = `${itemOf(first) as string}\n\n---\n\nbeta text`
    const out = await invoke(fixated, 10, { chapterNum: 1 })
    expect(itemOf(out)).toBe(fixated)
    expect(out.meta.chunkCount).toBe(2)
  })

  it('preserves frontmatter verbatim and never counts its --- as a chunk boundary', async () => {
    const md = `---\ntitle: Old\nnumber: 3\n---\n\n${CHAPTER(['tiny'])}`
    const out = await invoke(md, 10000, { chapterNum: 3 })
    expect(itemOf(out)).toMatch(/^---\ntitle: Old\nnumber: 3\n---\n/)
    expect(out.meta.chunkCount).toBe(1)
    const { body } = splitChapterFrontmatter(itemOf(out) as string)
    expect(parseChunks(body, '---')).toHaveLength(1)
  })

  it('single-part chapter: chunkCount 1, no separator added', async () => {
    const md = CHAPTER(['tiny'])
    const out = await invoke(md, 10000, { chapterNum: 1 })
    expect(out.meta.chunkCount).toBe(1)
    expect(itemOf(out)).not.toContain('\n\n---\n\n')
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
      toExchange({ id: 'ex-test', item: md, meta: { chapterNum: 2 } }),
      budgetCtx,
    )
    expect(out.meta.chunkCount).toBeGreaterThan(1)
    expect(parseChunks(itemOf(out) as string, '---')).toHaveLength(out.meta.chunkCount as number)
  })

  it('throws on an invalid partChars', async () => {
    await expect(invoke('x', 0)).rejects.toThrow(/partChars/)
    await expect(
      createChapterPartSplitter({ partChars: 0 }).invoke(
        toExchange({ id: 'ex-test', item: 'x', meta: {} }),
        ctx,
      ),
    ).rejects.toThrow(/partChars/)
  })
})
