import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Envelope, ExchangeInput, ParsedUri, SourceContext, TargetContext } from '@mt/core'
import { itemOf, toExchange } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSchemaDocSource, createSchemaDocTarget } from '../../src/schema-doc.js'

/**
 * T212 — schema-doc:// source reads a directory of `chapter<N>.schema.md` files
 * (the layout the target writes), one envelope per file, sorted by chapter number,
 * with a resumable cursor over the file list.
 */
describe('schema-doc:// source reads a directory of chapter docs (T212)', () => {
  let tempDir: string

  const uri = (path: string): ParsedUri => ({
    raw: `schema-doc://${path}`,
    scheme: 'schema-doc',
    host: path,
    path,
    query: {},
    fragment: '',
  })

  const ctx = () =>
    ({
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    }) as unknown as SourceContext & TargetContext

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mt-t212-'))
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  async function writeChapter(chapterNum: number, summary: string): Promise<void> {
    const target = createSchemaDocTarget(uri('schema'))
    await target.open(ctx())
    await target.write(
      toExchange({
        id: `chapter-${chapterNum}`,
        item: `# Chapter ${chapterNum}\n`,
        meta: { chapterNum, summary },
      }),
      ctx(),
    )
    await target.close(ctx())
  }

  async function collect<T>(iterable: AsyncIterable<ExchangeInput<T>>): Promise<Envelope<T>[]> {
    const out: Envelope<T>[] = []
    for await (const env of iterable) out.push(toExchange(env))
    return out
  }

  it('round trip: target writes two files, source yields two envelopes sorted by chapter', async () => {
    await writeChapter(2, 'Second.')
    await writeChapter(1, 'First.')

    const source = createSchemaDocSource(uri('schema'))
    const all = await collect(source.start(ctx()))

    expect(all).toHaveLength(2)
    expect(all.map((e) => (itemOf(e) as { title: string }).title)).toEqual([
      'Chapter 1',
      'Chapter 2',
    ])
    expect(all[0] && (itemOf(all[0]) as { summary: string }).summary).toBe('First.')
    expect(all[1] && (itemOf(all[1]) as { summary: string }).summary).toBe('Second.')
  })

  it('resume(ctx, 1) yields only the second file, with a stable id', async () => {
    await writeChapter(1, 'First.')
    await writeChapter(2, 'Second.')

    const source = createSchemaDocSource(uri('schema'))
    if (!source.resume) throw new Error('resume not supported')

    const all = await collect(source.start(ctx()))
    const tail = await collect(source.resume(ctx(), 1))

    expect(tail).toHaveLength(1)
    expect((tail[0] && itemOf(tail[0]))?.title).toBe('Chapter 2')
    expect(tail[0]?.id).toBe(all[1]?.id)
  })

  it('single .schema.md file still yields exactly one envelope', async () => {
    await writeChapter(1, 'Only.')

    const source = createSchemaDocSource(uri(join('schema', 'chapter1.schema.md')))
    const all = await collect(source.start(ctx()))

    expect(all).toHaveLength(1)
    expect((all[0] && itemOf(all[0]))?.title).toBe('Chapter 1')
  })
})
