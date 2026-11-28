import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExchangeInput, ParsedUri, SourceContext, TargetContext } from '@mt/core'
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
      {
        id: `chapter-${chapterNum}`,
        item: `# Chapter ${chapterNum}\n`,
        meta: { chapterNum, summary },
        variables: [],
      },
      ctx(),
    )
    await target.close(ctx())
  }

  async function collect<T>(
    iterable: AsyncIterable<ExchangeInput<T>>,
  ): Promise<ExchangeInput<T>[]> {
    const out: ExchangeInput<T>[] = []
    for await (const env of iterable) out.push(env)
    return out
  }

  it('round trip: target writes two files, source yields two envelopes sorted by chapter', async () => {
    await writeChapter(2, 'Second.')
    await writeChapter(1, 'First.')

    const source = createSchemaDocSource(uri('schema'))
    const all = await collect(source.start(ctx()))

    expect(all).toHaveLength(2)
    expect(all.map((e) => e.item.title)).toEqual(['Chapter 1', 'Chapter 2'])
    expect(all[0]?.item.summary).toBe('First.')
    expect(all[1]?.item.summary).toBe('Second.')
  })

  it('resume(ctx, 1) yields only the second file, with a stable id', async () => {
    await writeChapter(1, 'First.')
    await writeChapter(2, 'Second.')

    const source = createSchemaDocSource(uri('schema'))
    if (!source.resume) throw new Error('resume not supported')

    const all = await collect(source.start(ctx()))
    const tail = await collect(source.resume(ctx(), 1))

    expect(tail).toHaveLength(1)
    expect(tail[0]?.item.title).toBe('Chapter 2')
    expect(tail[0]?.id).toBe(all[1]?.id)
  })

  it('single .schema.md file still yields exactly one envelope', async () => {
    await writeChapter(1, 'Only.')

    const source = createSchemaDocSource(uri(join('schema', 'chapter1.schema.md')))
    const all = await collect(source.start(ctx()))

    expect(all).toHaveLength(1)
    expect(all[0]?.item.title).toBe('Chapter 1')
  })
})
