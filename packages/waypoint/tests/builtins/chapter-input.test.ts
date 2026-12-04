import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Envelope, ExchangeInput, ParsedUri, SourceContext } from '@mt/core'
import { itemOf, toExchange } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createChapterInputSource } from '../../src/chapter-input.js'

/**
 * WT018 — `chapter://` as a typed chapter source: the file name (normalized or authored)
 * or the `# Chapter N` / `# Глава N` heading decides what is a chapter.
 */

function chapterUri(path: string, query: Record<string, string> = {}): ParsedUri {
  const qs = Object.entries(query)
    .map(([key, value]) => `${key}=${value}`)
    .join('&')
  const raw = `chapter://${path}${qs ? `?${qs}` : ''}`
  return { scheme: 'chapter', raw, host: path, path, query, fragment: '' }
}

function sourceCtx(env: Record<string, string> = {}): SourceContext {
  return {
    run: { global: { project: { name: 'test', root: tmpdir() }, settings: {}, env } },
  } as unknown as SourceContext
}

async function collect(
  iterable: AsyncIterable<ExchangeInput<string>>,
): Promise<Envelope<string>[]> {
  const out: Envelope<string>[] = []
  for await (const env of iterable) out.push(toExchange(env))
  return out
}

describe('chapter-input source (WT018)', () => {
  let dir: string
  let ctx: SourceContext

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'chapter-input-'))
    ctx = sourceCtx()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads the normalized layout: chapter7.md is chapter 7 with no lang', async () => {
    writeFileSync(join(dir, 'chapter7.md'), '# Chapter 7\n\nbody')

    const out = await collect(createChapterInputSource<string>(chapterUri(dir)).start(ctx))

    expect(out).toHaveLength(1)
    expect(out[0] && itemOf(out[0])).toBe('# Chapter 7\n\nbody')
    expect(out[0]?.meta.chapterNum).toBe(7)
    expect(out[0]?.meta.lang).toBeUndefined()
    expect(out[0]?.meta.filePath).toBe(join(dir, 'chapter7.md'))
    expect(out[0]?.id).toBe(`chapter:${join(dir, 'chapter7.md')}`)
  })

  it('reads the authored layout and skips documents that are not chapters', async () => {
    writeFileSync(join(dir, 'chapter-1.en.md'), 'body one')
    writeFileSync(join(dir, 'index.md'), '# Overview\n\nnot a chapter')
    writeFileSync(join(dir, 'plot.md'), 'Prose notes, no heading at all.')

    const out = await collect(createChapterInputSource<string>(chapterUri(dir)).start(ctx))

    expect(out).toHaveLength(1)
    expect(out[0]?.meta.chapterNum).toBe(1)
    expect(out[0]?.meta.lang).toBe('en')
  })

  it('falls back to the chapter heading when the file name carries no number', async () => {
    writeFileSync(join(dir, 'opening.md'), '# Chapter 3\n\nbody')
    writeFileSync(join(dir, 'glava.md'), '# Глава 5\n\nтекст')

    const out = await collect(createChapterInputSource<string>(chapterUri(dir)).start(ctx))

    expect(out.map((env) => env.meta.chapterNum)).toEqual([3, 5])
  })

  it('narrows to ?only=, to MT_ONLY_CHAPTERS, and lets ?only= win over the env', async () => {
    for (const n of [1, 2, 3]) writeFileSync(join(dir, `chapter${n}.md`), `# Chapter ${n}`)

    const only = await collect(
      createChapterInputSource<string>(chapterUri(dir, { only: '2,3' })).start(ctx),
    )
    expect(only.map((env) => env.meta.chapterNum)).toEqual([2, 3])

    const fromEnv = await collect(
      createChapterInputSource<string>(chapterUri(dir)).start(sourceCtx({ MT_ONLY_CHAPTERS: '1' })),
    )
    expect(fromEnv.map((env) => env.meta.chapterNum)).toEqual([1])

    const both = await collect(
      createChapterInputSource<string>(chapterUri(dir, { only: '3' })).start(
        sourceCtx({ MT_ONLY_CHAPTERS: '1,2' }),
      ),
    )
    expect(both.map((env) => env.meta.chapterNum)).toEqual([3])
  })

  it('orders by lang, then chapter number', async () => {
    mkdirSync(join(dir, 'en'), { recursive: true })
    mkdirSync(join(dir, 'ru'), { recursive: true })
    writeFileSync(join(dir, 'ru', 'chapter2.md'), '# Chapter 2')
    writeFileSync(join(dir, 'en', 'chapter10.md'), '# Chapter 10')
    writeFileSync(join(dir, 'en', 'chapter2.md'), '# Chapter 2')

    const out = await collect(createChapterInputSource<string>(chapterUri(dir)).start(ctx))

    expect(out.map((env) => `${String(env.meta.lang)}:${String(env.meta.chapterNum)}`)).toEqual([
      'en:2',
      'en:10',
      'ru:2',
    ])
  })

  it('resume(ctx, 2) yields only the tail', async () => {
    for (const n of [1, 2, 3]) writeFileSync(join(dir, `chapter${n}.md`), `# Chapter ${n}`)

    const source = createChapterInputSource<string>(chapterUri(dir))
    if (!source.resume) throw new Error('resume not supported')

    const tail = await collect(source.resume(ctx, 2))
    expect(tail).toHaveLength(1)
    expect(tail[0]?.meta.chapterNum).toBe(3)
  })

  it('yields nothing when the root directory is missing', async () => {
    const missing = join(dir, 'nope')

    const out = await collect(createChapterInputSource<string>(chapterUri(missing)).start(ctx))

    expect(out).toEqual([])
  })

  it('throws at factory time on a malformed ?only=', () => {
    expect(() => createChapterInputSource<string>(chapterUri(dir, { only: '1,x,' }))).toThrow(
      `chapter source 'chapter://${dir}?only=1,x,': ?only must be a comma-separated list of chapter numbers or ranges, got '1,x,'`,
    )
  })

  it('lets numbered names decide the corpus: a derived summary is not a second chapter', async () => {
    mkdirSync(join(dir, 'en'), { recursive: true })
    mkdirSync(join(dir, 'schema'), { recursive: true })
    writeFileSync(join(dir, 'en', 'chapter1.md'), '# Chapter 1: The Donation\n\nbody')
    writeFileSync(
      join(dir, 'schema', 'chapter1.summary.md'),
      '# Chapter 1: The Donation\n\nsummary',
    )

    const out = await collect(createChapterInputSource<string>(chapterUri(dir)).start(ctx))

    expect(out).toHaveLength(1)
    expect(out[0]?.meta.chapterNum).toBe(1)
    expect(out[0]?.meta.lang).toBe('en')
    expect(out[0]?.meta.filePath).toBe(join(dir, 'en', 'chapter1.md'))
  })

  it('numbers the whole corpus from headings when no file name carries a number', async () => {
    writeFileSync(join(dir, 'middle.md'), '# Chapter 1\n\nbody')
    writeFileSync(join(dir, 'glava.md'), '# Глава 2\n\nтекст')
    writeFileSync(join(dir, 'opening.md'), '# Chapter 3\n\nbody')
    writeFileSync(join(dir, 'notes.md'), 'Prose, no heading at all.')

    const out = await collect(createChapterInputSource<string>(chapterUri(dir)).start(ctx))

    expect(out.map((env) => env.meta.chapterNum)).toEqual([1, 2, 3])
  })

  it('a single .md file root is a one-file corpus', async () => {
    const named = join(dir, 'chapter-3.en.md')
    writeFileSync(named, 'body three')
    const byName = await collect(createChapterInputSource<string>(chapterUri(named)).start(ctx))
    expect(byName).toHaveLength(1)
    expect(byName[0]?.meta.chapterNum).toBe(3)
    expect(byName[0]?.meta.lang).toBe('en')
    expect(byName[0]?.meta.filePath).toBe(named)

    const headed = join(dir, 'notes.md')
    writeFileSync(headed, '# Глава 4\n\nтекст')
    const byHeading = await collect(createChapterInputSource<string>(chapterUri(headed)).start(ctx))
    expect(byHeading.map((env) => env.meta.chapterNum)).toEqual([4])

    const plain = join(dir, 'index.md')
    writeFileSync(plain, '# Overview\n\nnot a chapter')
    const none = await collect(createChapterInputSource<string>(chapterUri(plain)).start(ctx))
    expect(none).toEqual([])
  })

  it('?split=chunks yields one normalized part when no separators exist', async () => {
    writeFileSync(join(dir, 'chapter1.md'), '# Chapter 1\n\nbody')

    const out = await collect(
      createChapterInputSource<string>(chapterUri(dir, { split: 'chunks' })).start(ctx),
    )

    expect(out).toHaveLength(1)
    expect(out[0] && itemOf(out[0])).toBe('# Chapter 1\n\nbody')
    expect(out[0]?.meta).toMatchObject({ chapterNum: 1, partIndex: 0, partCount: 1 })
    expect(out[0]?.meta.filePath).toBe(join(dir, 'chapter1.md'))
    expect(out[0]?.id).toBe(`chapter:${join(dir, 'chapter1.md')}#part0`)
  })

  it('?split=chunks fans out on --- separators in order and preserves lang', async () => {
    mkdirSync(join(dir, 'en'), { recursive: true })
    writeFileSync(
      join(dir, 'en', 'chapter2.md'),
      'part one\n\n---\n\npart two\n\n---\n\npart three',
    )

    const out = await collect(
      createChapterInputSource<string>(chapterUri(dir, { split: 'chunks' })).start(ctx),
    )

    expect(out.map((env) => itemOf(env))).toEqual(['part one', 'part two', 'part three'])
    expect(out.map((env) => env.meta.partIndex)).toEqual([0, 1, 2])
    expect(out.map((env) => env.meta.partCount)).toEqual([3, 3, 3])
    expect(out.map((env) => env.meta.chapterNum)).toEqual([2, 2, 2])
    expect(out.map((env) => env.meta.lang)).toEqual(['en', 'en', 'en'])
    expect(out.map((env) => env.id)).toEqual(
      [0, 1, 2].map((i) => `chapter:${join(dir, 'en', 'chapter2.md')}#part${i}`),
    )
  })

  it('?split=chunks does not count the frontmatter delimiters as separators', async () => {
    writeFileSync(
      join(dir, 'chapter3.md'),
      '---\ntitle: Three\nchapter: 3\n---\n\nfirst\n\n---\n\nsecond\n',
    )

    const out = await collect(
      createChapterInputSource<string>(chapterUri(dir, { split: 'chunks' })).start(ctx),
    )

    expect(out.map((env) => itemOf(env))).toEqual(['first', 'second'])
    expect(out.map((env) => env.meta.partIndex)).toEqual([0, 1])
    expect(out.map((env) => env.meta.partCount)).toEqual([2, 2])
    expect(out[0]?.meta.chapterNum).toBe(3)
  })

  it('?split=chunks keeps ?only= and resume working across parts', async () => {
    writeFileSync(join(dir, 'chapter1.md'), 'a\n\n---\n\nb')
    writeFileSync(join(dir, 'chapter2.md'), 'c')
    writeFileSync(join(dir, 'chapter3.md'), 'd\n\n---\n\ne')

    const only = await collect(
      createChapterInputSource<string>(chapterUri(dir, { split: 'chunks', only: '1,2' })).start(
        ctx,
      ),
    )
    expect(only.map((env) => itemOf(env))).toEqual(['a', 'b', 'c'])

    const source = createChapterInputSource<string>(chapterUri(dir, { split: 'chunks' }))
    if (!source.resume) throw new Error('resume not supported')
    const tail = await collect(source.resume(ctx, 3))
    expect(tail.map((env) => itemOf(env))).toEqual(['d', 'e'])
  })

  it('throws at factory time on an unknown ?split=', () => {
    expect(() =>
      createChapterInputSource<string>(chapterUri(dir, { split: 'paragraphs' })),
    ).toThrow(
      `chapter source 'chapter://${dir}?split=paragraphs': unknown ?split value 'paragraphs' (allowed: chunks)`,
    )
  })

  it('yields nothing when the root file is missing', async () => {
    const missing = join(dir, 'nope', 'chapter1.md')

    const out = await collect(createChapterInputSource<string>(chapterUri(missing)).start(ctx))

    expect(out).toEqual([])
  })
})
