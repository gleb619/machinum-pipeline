import { describe, expect, it } from 'vitest'

import { ChapterDocNode, readChapterDoc, writeChapterDoc } from '../src/modification/chapter-doc.js'
import { paragraphLines } from './chapter-doc-helpers.js'

// ---------------------------------------------------------------------------
// Chapter metadata API (T210)
// ---------------------------------------------------------------------------

describe('ChapterDoc.metadata()', () => {
  it('exposes typed accessors from frontmatter', () => {
    const md =
      '---\nnumber: 3\nseries: demo-serial\nwarnings:\n  - id: w\n    text: note\n---\n\n# Title\n\nBody.'
    const meta = readChapterDoc(md).metadata()

    expect(meta.number).toBe(3)
    expect(meta.series).toBe('demo-serial')
    expect(meta.warnings).toEqual([{ id: 'w', text: 'note' }])
    expect(meta.keys()).toEqual(['number', 'series', 'warnings'])
  })

  it('adds a new key, refuses overwrite, and set overwrites', async () => {
    const doc = readChapterDoc('# Title\n\nBody.')
    const meta = doc.metadata()

    meta.add('reviewer', 'alice')
    expect(meta.has('reviewer')).toBe(true)
    expect(meta.get('reviewer')).toBe('alice')
    expect(() => meta.add('reviewer', 'bob')).toThrow('Metadata key already exists: reviewer')

    meta.set('reviewer', 'bob')
    expect(meta.get('reviewer')).toBe('bob')

    const md = await writeChapterDoc(doc)
    expect(md).toContain('reviewer: bob')
    expect(readChapterDoc(md).metadata().get('reviewer')).toBe('bob')
  })

  it('removes keys and treats undefined set as remove', async () => {
    const doc = readChapterDoc(
      '---\nnumber: 1\nseries: s\nreviewer: alice\n---\n\n# Title\n\nBody.',
    )
    const meta = doc.metadata()

    meta.remove('reviewer')
    meta.set('series', undefined)
    expect(meta.has('reviewer')).toBe(false)
    expect(meta.has('series')).toBe(false)
    expect(doc.meta).toBeUndefined()

    const md = await writeChapterDoc(doc)
    expect(md).not.toContain('reviewer:')
    expect(md).not.toContain('series:')
    expect(md).toContain('number: 1')
  })

  it('round-trips unknown keys with alphabetical ordering', async () => {
    const md = `---
number: 1
zebra: last
alpha: first
nested:
  b: 2
  a: 1
tags:
  - y
  - x
---

# Title

Body.`
    const doc = readChapterDoc(md)
    expect(doc.meta).toEqual({
      zebra: 'last',
      alpha: 'first',
      nested: { b: 2, a: 1 },
      tags: ['y', 'x'],
    })

    const out = await writeChapterDoc(doc)
    const front = out.slice(out.indexOf('---'), out.indexOf('---', 3) + 3)
    const alphaAt = front.indexOf('alpha:')
    const nestedAt = front.indexOf('nested:')
    const tagsAt = front.indexOf('tags:')
    const zebraAt = front.indexOf('zebra:')
    expect(alphaAt).toBeGreaterThan(-1)
    expect(alphaAt).toBeLessThan(nestedAt)
    expect(nestedAt).toBeLessThan(tagsAt)
    expect(tagsAt).toBeLessThan(zebraAt)
    expect(front.indexOf('number:')).toBeLessThan(alphaAt)

    const again = readChapterDoc(out)
    expect(again.metadata().get('alpha')).toBe('first')
    expect(again.metadata().get('nested')).toEqual({ a: 1, b: 2 })
    expect(again.metadata().get('tags')).toEqual(['y', 'x'])
  })

  it('handles no-frontmatter input and warnings parity via metadata()', () => {
    const bare = readChapterDoc('# Title\n\nBody.')
    expect(bare).toBeInstanceOf(ChapterDocNode)
    expect(bare.metadata().number).toBeUndefined()
    expect(bare.metadata().keys()).toEqual([])

    const withWarn = readChapterDoc(
      '---\nwarnings:\n  - id: 1\n    text: hi\n---\n\n# Title\n\nBody.',
    )
    expect(withWarn.metadata().warnings).toEqual(withWarn.warnings)
    expect(withWarn.metadata().has('warnings')).toBe(true)
  })

  it('toObject mirrors typed + extra keys', () => {
    const doc = readChapterDoc('---\nnumber: 9\nreviewer: alice\n---\n\n# Title\n\nBody.')
    expect(doc.metadata().toObject()).toEqual({ number: 9, reviewer: 'alice' })
  })
})

// ---------------------------------------------------------------------------
// chapterTree() body view
// ---------------------------------------------------------------------------

describe('ChapterDocNode.chapterTree()', () => {
  it('exposes chunks/paragraphs/lines over the doc body', () => {
    const doc = readChapterDoc('# Title\n\nOne line.\nSecond line.\n\nOther para.')
    const tree = doc.chapterTree()

    expect(tree.title).toBe('Title')
    expect(tree.lines().map((l) => l.text)).toEqual(['One line.', 'Second line.', 'Other para.'])
    expect(tree.paragraphs()).toHaveLength(2)
  })

  it('reflects line mutations in the chapter snapshot and writeChapterDoc', async () => {
    const doc = readChapterDoc('# Title\n\nHello world.\n\nSecond paragraph.')
    const line = doc.chapterTree().paragraphs()[0]?.lines[0]
    expect(line).toBeDefined()
    if (line) line.text = 'Goodbye world.'

    expect(paragraphLines(doc)).toEqual([['Goodbye world.'], ['Second paragraph.']])
    expect(doc.chapter.content).toBe('Goodbye world.\n\nSecond paragraph.')

    const md = await writeChapterDoc(doc)
    expect(md).toContain('Goodbye world.')
    expect(md).not.toContain('Hello world.')
  })

  it('reflects title mutations both ways', async () => {
    const doc = readChapterDoc('# Old\n\nBody.')
    doc.chapterTree().title = 'New'
    expect(doc.chapter.title).toBe('New')

    const newer = doc.chapter.toChapter()
    newer.title = 'Newer'
    doc.chapter = newer
    expect(doc.chapterTree().title).toBe('Newer')

    const md = await writeChapterDoc(doc)
    expect(md).toContain('# Newer')
  })

  it('keeps --- lines as plain body lines (no chunk split)', () => {
    const doc = readChapterDoc('# Title\n\nBefore.\n\n---\n\nAfter.')
    const tree = doc.chapterTree()

    expect(tree.chunks()).toHaveLength(1)
    expect(tree.lines().map((l) => l.text)).toContain('---')
  })

  it('chapter body setter rebuilds the tree', () => {
    const doc = readChapterDoc('# Title\n\nOld body.')
    doc.chapterTree().content = 'Fresh line one.\nFresh line two.'

    expect(
      doc
        .chapterTree()
        .lines()
        .map((l) => l.text),
    ).toEqual(['Fresh line one.', 'Fresh line two.'])
    expect(paragraphLines(doc)).toEqual([['Fresh line one.', 'Fresh line two.']])
  })

  it('rebuilds the tree with extra options (tokenize) preserving content', () => {
    const doc = readChapterDoc('# Title\n\nalpha beta')
    const tree = doc.chapterTree({ tokenize: (body) => [{ tokenId: 0, text: body }] })

    expect(tree.chunks()[0]?.tokens()).toHaveLength(1)
    expect(paragraphLines(doc)).toEqual([['alpha beta']])
  })
})
