import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Exchange, ExchangeMeta, ParsedUri, TargetContext } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createChapterOutputTarget } from '../../src/chapter-output.js'

import '../../src/chapter-output.js'
import { toExchange } from '@mt/core'

let exchangeSeq = 0

/** Full Exchange for a write: the target takes `Exchange<T>`, so fill the required fields. */
function env(item: string, meta: ExchangeMeta = {}): Exchange<string> {
  exchangeSeq += 1
  return toExchange({ id: `e${exchangeSeq}`, item, meta })
}

describe('chapter-output target — path validation', () => {
  let tempDir: string
  let baseDir: string
  let ctx: TargetContext

  const uri = (query: Record<string, string> = {}): ParsedUri => ({
    scheme: 'chapter',
    raw: `chapter://${baseDir}`,
    host: baseDir,
    path: baseDir,
    query,
    fragment: '',
  })

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'chapter-output-test-'))
    baseDir = join(tempDir, 'chapters')
    mkdirSync(baseDir, { recursive: true })
    ctx = {
      run: {
        runId: 'run-1',
        global: { project: { name: 'test', root: tempDir }, settings: {} },
      },
    } as unknown as TargetContext
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('writes <lang>/chapter<num>.md for valid meta', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)
    await target.write(env('# Глава 3', { lang: 'ru', chapterNum: 3 }), ctx)
    await target.close(ctx)

    expect(readFileSync(join(baseDir, 'ru', 'chapter3.md'), 'utf-8')).toBe('# Глава 3')
  })

  it('writes chapter<num>.md at the root when lang is absent', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)
    await target.write(env('# One'), ctx)
    await target.close(ctx)

    expect(readFileSync(join(baseDir, 'chapter1.md'), 'utf-8')).toBe('# One')
  })

  it('rejects mdOutputs intents instead of dropping them silently', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)

    await expect(
      target.write(
        env('# One', {
          mdOutputs: [{ name: 'intro', filename: 'intro.md', content: '# Intro' }],
        }),
        ctx,
      ),
    ).rejects.toThrow(/mdOutputs intents \(intro\) are not supported/)

    await target.close(ctx)
    expect(existsSync(join(baseDir, 'intro.md'))).toBe(false)
  })

  it('rejects lang that escapes the target root', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)
    await expect(target.write(env('x', { lang: '../x', chapterNum: 1 }), ctx)).rejects.toThrow(
      /meta\.lang/,
    )

    expect(readdirSync(baseDir)).toEqual([])
    expect(existsSync(join(tempDir, 'x'))).toBe(false)
  })

  it('rejects lang containing a path separator', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)
    await expect(target.write(env('x', { lang: 'a/b', chapterNum: 1 }), ctx)).rejects.toThrow(
      /meta\.lang/,
    )

    expect(readdirSync(baseDir)).toEqual([])
    expect(existsSync(join(baseDir, 'a'))).toBe(false)
  })

  it('rejects a string chapterNum that escapes via the filename', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)
    await expect(target.write(env('x', { chapterNum: '1/../../x' }), ctx)).rejects.toThrow(
      /meta\.chapterNum/,
    )

    expect(readdirSync(baseDir)).toEqual([])
    expect(existsSync(join(tempDir, 'x.md'))).toBe(false)
  })

  it('rejects a negative chapterNum', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)
    await expect(target.write(env('x', { chapterNum: -1 }), ctx)).rejects.toThrow(
      /meta\.chapterNum/,
    )

    expect(readdirSync(baseDir)).toEqual([])
  })

  it('rejects a non-integer chapterNum', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)
    await expect(target.write(env('x', { chapterNum: 1.5 }), ctx)).rejects.toThrow(
      /meta\.chapterNum/,
    )

    expect(readdirSync(baseDir)).toEqual([])
  })

  it('rejects a NaN chapterNum', async () => {
    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)
    await expect(target.write(env('x', { chapterNum: Number.NaN }), ctx)).rejects.toThrow(
      /meta\.chapterNum/,
    )

    expect(readdirSync(baseDir)).toEqual([])
  })
  it('?prune=true deletes stale chapters at the root and in lang subdirs', async () => {
    mkdirSync(join(baseDir, 'ru'), { recursive: true })
    mkdirSync(join(baseDir, 'schema'), { recursive: true })
    writeFileSync(join(baseDir, 'chapter2.md'), 'stale root')
    writeFileSync(join(baseDir, 'ru', 'chapter3.md'), 'stale ru')
    writeFileSync(join(baseDir, 'ru', 'notes.md'), 'keep')
    writeFileSync(join(baseDir, 'schema', 'chapter1.schema.md'), 'keep')

    const target = createChapterOutputTarget<string>(uri({ prune: 'true' }))
    await target.open(ctx)

    expect(readdirSync(baseDir).sort()).toEqual(['ru', 'schema'])
    expect(readdirSync(join(baseDir, 'ru')).sort()).toEqual(['notes.md'])
    expect(existsSync(join(baseDir, 'schema', 'chapter1.schema.md'))).toBe(true)

    await target.write(env('# One', { chapterNum: 1 }), ctx)
    await target.close(ctx)
    expect(readFileSync(join(baseDir, 'chapter1.md'), 'utf-8')).toBe('# One')
  })

  it('?prune=true never prunes on resume', async () => {
    writeFileSync(join(baseDir, 'chapter1.md'), 'kept')
    mkdirSync(join(baseDir, 'ru'), { recursive: true })
    writeFileSync(join(baseDir, 'ru', 'chapter2.md'), 'kept too')

    const target = createChapterOutputTarget<string>(uri({ prune: 'true' }))
    await target.open({ ...ctx, resumeCursor: 1 } as unknown as TargetContext)

    expect(readFileSync(join(baseDir, 'chapter1.md'), 'utf-8')).toBe('kept')
    expect(readFileSync(join(baseDir, 'ru', 'chapter2.md'), 'utf-8')).toBe('kept too')
    await target.close(ctx)
  })

  it('prunes nothing without ?prune', async () => {
    writeFileSync(join(baseDir, 'chapter9.md'), 'stale')

    const target = createChapterOutputTarget<string>(uri())
    await target.open(ctx)

    expect(readFileSync(join(baseDir, 'chapter9.md'), 'utf-8')).toBe('stale')
    await target.close(ctx)
  })
})
