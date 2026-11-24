import { createExchange, getVariable, variable } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'

import {
  type ChapterDoc,
  type ChapterDocNode,
  chapterDoc,
  chapterDocEmit,
} from '../src/modification/chapter-doc.js'
import { paragraphLines } from './chapter-doc-helpers.js'

type MdOut = { name: string; subdir: string; filename: string; content: string }

describe('chapterDoc tool', () => {
  it('wraps writeChapterDoc and sets mdOutputs variable when chapterNum present', async () => {
    const env = createExchange(
      { title: 'Test Chapter', body: 'Hello world.' },
      { id: 'ch-1', meta: { chapterNum: 2 }, variables: [variable('keep', 7)] },
    )

    const result = await chapterDoc.invoke(env, {} as ToolContext)

    expect(result.item).toContain('# Test Chapter')
    expect(result.item).toContain('Hello world.')
    expect(result.item).toContain('number: 2')

    expect(getVariable<MdOut[]>(result, 'mdOutputs')).toEqual([
      { name: 'chapter', subdir: '', filename: 'chapter2.md', content: result.item },
    ])
    expect(getVariable<ChapterDoc>(result, 'chapterDoc')?.chapter.title).toBe('Test Chapter')
    expect(result.meta.mdOutputs).toBeUndefined()
    // id + pre-existing variables propagate
    expect(result.id).toBe('ch-1')
    expect(getVariable(result, 'keep')).toBe(7)
  })

  it('reads number from item when meta.chapterNum is absent', async () => {
    const env = createExchange({ title: 'Test', body: 'Body.', number: 9 })

    const result = await chapterDoc.invoke(env, {} as ToolContext)
    expect(result.item).toContain('number: 9')
    expect(getVariable(result, 'mdOutputs')).toBeUndefined()
  })

  it('omits number from frontmatter when no source available', async () => {
    const env = createExchange({ title: 'Test', body: 'Body.' })

    const result = await chapterDoc.invoke(env, {} as ToolContext)
    expect(result.item).not.toContain('number:')
  })

  it('reads warnings from the warnings variable', async () => {
    const env = createExchange(
      { title: 'Warned', body: 'Body.' },
      {
        meta: { chapterNum: 1 },
        variables: [
          variable('warnings', [
            { id: 'w1', text: 'Warning one' },
            { id: 'w2', text: 'Warning two' },
          ]),
        ],
      },
    )

    const result = await chapterDoc.invoke(env, {} as ToolContext)
    expect(result.item).toContain('warnings:')
    expect(result.item).toContain('id: w1')
    expect(result.item).toContain('text: Warning one')
  })

  it('reads series from meta.chapterSeries', async () => {
    const env = createExchange(
      { title: 'Series', body: 'Body.' },
      { meta: { chapterNum: 1, chapterSeries: 'chapter09.en.md, chapter10.en.md' } },
    )

    const result = await chapterDoc.invoke(env, {} as ToolContext)
    expect(result.item).toContain('series: chapter09.en.md, chapter10.en.md')
  })

  it('does not set mdOutputs when chapterNum is missing', async () => {
    const env = createExchange({ title: 'Test', body: 'Body.' })

    const result = await chapterDoc.invoke(env, {} as ToolContext)
    expect(getVariable(result, 'mdOutputs')).toBeUndefined()
  })

  it('chapterDocEmit throws when no chapter number is known for the filename', async () => {
    const env = createExchange('Body.', { meta: { chapterNum: null } })

    await expect(chapterDocEmit.invoke(env, {} as ToolContext)).rejects.toThrow(
      'no chapter number known',
    )
  })

  it('appends to existing mdOutputs without overwriting', async () => {
    const env = createExchange(
      { title: 'Test', body: 'Body.' },
      {
        meta: { chapterNum: 3 },
        variables: [
          variable('mdOutputs', [
            { name: 'existing', subdir: 'tmp', filename: 'x.md', content: 'x' },
          ]),
        ],
      },
    )

    const result = await chapterDoc.invoke(env, {} as ToolContext)

    const mdOutputs = getVariable<MdOut[]>(result, 'mdOutputs') ?? []
    expect(mdOutputs).toHaveLength(2)
    expect(mdOutputs[0]).toEqual({
      name: 'existing',
      subdir: 'tmp',
      filename: 'x.md',
      content: 'x',
    })
    expect(mdOutputs[1]).toEqual({
      name: 'chapter',
      subdir: '',
      filename: 'chapter3.md',
      content: result.item,
    })
  })

  it('does not duplicate h1 title when string body starts with "# Title"', async () => {
    const env = createExchange(
      { title: 'Test Title', body: '# Test Title\n\nBody text here.' },
      { meta: { chapterNum: 1 } },
    )

    const result = await chapterDoc.invoke(env, {} as ToolContext)
    const matches = result.item.match(/^# Test Title$/gm)
    expect(matches).toHaveLength(1)
  })

  it('splits string body by blank lines into paragraphs', async () => {
    const env = createExchange(
      {
        title: 'String Body',
        body: 'Paragraph one line one.\n\nParagraph two line one.\nParagraph two line two.\n\nParagraph three.',
      },
      { meta: { chapterNum: 1 } },
    )

    const result = await chapterDoc.invoke(env, {} as ToolContext)
    const doc = getVariable<ChapterDoc>(result, 'chapterDoc') as ChapterDocNode

    expect(paragraphLines(doc)).toEqual([
      ['Paragraph one line one.'],
      ['Paragraph two line one.', 'Paragraph two line two.'],
      ['Paragraph three.'],
    ])
  })

  it('merges input.meta into the chapterDoc variable and frontmatter', async () => {
    const env = createExchange(
      {
        title: 'Meta Pass',
        body: 'Body.',
        number: 1,
        meta: { reviewer: 'alice', number: 42 },
      },
      { meta: { chapterNum: 1 } },
    )

    const result = await chapterDoc.invoke(env, {} as ToolContext)
    const doc = getVariable<ChapterDoc>(result, 'chapterDoc') as ChapterDocNode

    expect(doc.number).toBe(42)
    expect(doc.meta).toEqual({ reviewer: 'alice' })
    expect(result.item).toContain('number: 42')
    expect(result.item).toContain('reviewer: alice')
    expect(doc.metadata().get('reviewer')).toBe('alice')
  })
})
