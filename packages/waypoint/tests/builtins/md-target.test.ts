import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Exchange, ExchangeMeta, ParsedUri, SourceContext, TargetContext } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMdTarget } from '../../src/md.js'

import '../../src/md.js'
import { toExchange } from '@mt/core'

let exchangeSeq = 0

/** Build a full Exchange literal from the loose `{ item, meta }` shape the target reads. */
function exchange<T>(input: { item: T; meta?: ExchangeMeta }): Exchange<T> {
  exchangeSeq += 1
  return toExchange({ id: `e${exchangeSeq}`, item: input.item, meta: input.meta ?? {} })
}

describe('md target', () => {
  let tempDir: string
  let filePath: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'md-test-'))
    filePath = join(tempDir, 'out.md')
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('should append markdown content to file', async () => {
    const uri: ParsedUri = {
      raw: `md://${filePath}`,
      scheme: 'md',
      host: filePath,
      path: filePath,
      query: {},
      fragment: '',
    }

    const target = createMdTarget(uri)
    const ctx = {
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    } as unknown as SourceContext
    await target.open(ctx)
    await target.write(exchange({ item: '# Line 1', meta: {} }), ctx)
    await target.write(exchange({ item: '# Line 2', meta: {} }), ctx)
    await target.close(ctx)

    const content = readFileSync(filePath, 'utf-8')
    expect(content).toBe('# Line 1\n# Line 2\n')
  })

  it('should throw if write is called before open', async () => {
    const uri: ParsedUri = {
      raw: `md://${filePath}`,
      scheme: 'md',
      host: filePath,
      path: filePath,
      query: {},
      fragment: '',
    }

    const target = createMdTarget(uri)
    const ctx = {
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    } as unknown as SourceContext
    await expect(target.write(exchange({ item: 'x', meta: {} }), ctx)).rejects.toThrow(
      'Target not opened. Call open() before write().',
    )
  })

  it('should write chapter1.md, chapter2.md when given two envelopes without meta.chapterNum', async () => {
    const dir = join(tempDir, 'output')
    const uri: ParsedUri = {
      raw: `md://${dir}`,
      scheme: 'md',
      host: dir,
      path: dir,
      query: {},
      fragment: '',
    }

    const target = createMdTarget(uri)
    const ctx = {
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    } as unknown as SourceContext
    await target.open(ctx)
    await target.write(exchange({ item: '# Chapter 1', meta: {} }), ctx)
    await target.write(exchange({ item: '# Chapter 2', meta: {} }), ctx)
    await target.close(ctx)

    expect(readFileSync(join(dir, 'chapter1.md'), 'utf-8')).toBe('# Chapter 1')
    expect(readFileSync(join(dir, 'chapter2.md'), 'utf-8')).toBe('# Chapter 2')
  })

  it('logs how many files it wrote in directory mode', async () => {
    const dir = join(tempDir, 'logged')
    const uri: ParsedUri = {
      raw: `md://${dir}`,
      scheme: 'md',
      host: dir,
      path: dir,
      query: {},
      fragment: '',
    }

    const info = vi.fn()
    const target = createMdTarget(uri)
    const ctx = {
      run: {
        global: { project: { name: 'test', root: tempDir }, settings: {} },
        logger: { info, warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      },
    } as unknown as TargetContext
    await target.open(ctx)
    await target.write(exchange({ item: '# One', meta: {} }), ctx)
    await target.write(exchange({ item: '# Two', meta: {} }), ctx)
    await target.close(ctx)

    expect(info).toHaveBeenCalledWith(`md target 'md://${dir}' wrote 2 file(s) under ${dir}`)
  })

  it('should use meta.chapterNum for filenames in directory mode', async () => {
    const dir = join(tempDir, 'output')
    const uri: ParsedUri = {
      raw: `md://${dir}`,
      scheme: 'md',
      host: dir,
      path: dir,
      query: {},
      fragment: '',
    }

    const target = createMdTarget(uri)
    const ctx = {
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    } as unknown as SourceContext
    await target.open(ctx)
    await target.write(exchange({ item: '# First', meta: { chapterNum: 5 } }), ctx)
    await target.write(exchange({ item: '# Second', meta: { chapter: 10 } }), ctx)
    await target.close(ctx)

    expect(readFileSync(join(dir, 'chapter5.md'), 'utf-8')).toBe('# First')
    expect(readFileSync(join(dir, 'chapter10.md'), 'utf-8')).toBe('# Second')
  })

  it('should write files from meta.mdOutputs under the target root', async () => {
    const baseDir = join(tempDir, 'chapters')
    const uri: ParsedUri = {
      raw: `md://${baseDir}`,
      scheme: 'md',
      host: baseDir,
      path: baseDir,
      query: {},
      fragment: '',
    }

    const target = createMdTarget(uri)
    const ctx = {
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    } as unknown as SourceContext
    await target.open(ctx)
    await target.write(
      exchange({
        item: 'should be ignored',
        meta: {
          mdOutputs: [
            { name: 'intro', subdir: '', filename: 'intro.md', content: '# Custom Intro' },
            { name: 'outro', subdir: '', filename: 'outro.md', content: '# Custom Outro' },
          ],
        },
      }),
      ctx,
    )
    await target.close(ctx)

    expect(readFileSync(join(baseDir, 'intro.md'), 'utf-8')).toBe('# Custom Intro')
    expect(readFileSync(join(baseDir, 'outro.md'), 'utf-8')).toBe('# Custom Outro')
    expect(() => readFileSync(join(baseDir, 'chapter1.md'), 'utf-8')).toThrow()
  })
})

describe('md target — chapter number validation', () => {
  let tempDir: string
  let ctx: TargetContext

  const uri = (path: string): ParsedUri => ({
    raw: `md://${path}`,
    scheme: 'md',
    host: path,
    path,
    query: {},
    fragment: '',
  })

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'md-chapnum-'))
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

  it('rejects a chapterNum that would escape the target root', async () => {
    const dir = join(tempDir, 'chapters')
    const target = createMdTarget<string>(uri(dir))
    await target.open(ctx)
    await expect(
      target.write(exchange({ item: 'x', meta: { chapterNum: 'a/../../outside/pwned' } }), ctx),
    ).rejects.toThrow(/meta\.chapterNum/)
    await target.close(ctx)

    expect(existsSync(join(tempDir, 'outside', 'pwned.md'))).toBe(false)
    expect(existsSync(join(tempDir, 'outside'))).toBe(false)
  })

  it('keeps chapterNum 0 instead of falling back to auto-numbering', async () => {
    const dir = join(tempDir, 'zero')
    const target = createMdTarget<string>(uri(dir))
    await target.open(ctx)
    await target.write(exchange({ item: '# Zero', meta: { chapterNum: 0 } }), ctx)
    await target.write(exchange({ item: '# One', meta: {} }), ctx)
    await target.close(ctx)

    expect(readFileSync(join(dir, 'chapter0.md'), 'utf-8')).toBe('# Zero')
    expect(readFileSync(join(dir, 'chapter1.md'), 'utf-8')).toBe('# One')
  })

  it('rejects a duplicate chapterNum instead of overwriting the first chapter', async () => {
    const dir = join(tempDir, 'dup')
    const target = createMdTarget<string>(uri(dir))
    await target.open(ctx)
    await target.write(exchange({ item: '# First', meta: { chapterNum: 7 } }), ctx)
    await expect(
      target.write(exchange({ item: '# Second', meta: { chapterNum: 7 } }), ctx),
    ).rejects.toThrow(/duplicate chapter numbers/)
    await target.close(ctx)

    expect(readFileSync(join(dir, 'chapter7.md'), 'utf-8')).toBe('# First')
  })

  it.each([
    ['negative', -1],
    ['fractional', 1.5],
    ['string', 'abc'],
    ['NaN', Number.NaN],
  ])('rejects a %s chapterNum', async (_label, chapterNum) => {
    const dir = join(tempDir, 'invalid')
    const target = createMdTarget<string>(uri(dir))
    await target.open(ctx)
    await expect(target.write(exchange({ item: 'x', meta: { chapterNum } }), ctx)).rejects.toThrow(
      /meta\.chapterNum must be a non-negative integer/,
    )
    await target.close(ctx)

    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
  })

  it('falls back to the legacy chapter key and validates it too', async () => {
    const dir = join(tempDir, 'legacy')
    const target = createMdTarget<string>(uri(dir))
    await target.open(ctx)
    await target.write(exchange({ item: '# Legacy', meta: { chapter: 4 } }), ctx)
    await expect(target.write(exchange({ item: 'x', meta: { chapter: -2 } }), ctx)).rejects.toThrow(
      /meta\.chapter must be a non-negative integer/,
    )
    await target.close(ctx)

    expect(readFileSync(join(dir, 'chapter4.md'), 'utf-8')).toBe('# Legacy')
  })

  it('keeps a string meta.chapter as the routing key it has always been', async () => {
    const dir = join(tempDir, 'views')
    const target = createMdTarget<string>(uri(dir))
    await target.open(ctx)
    await target.write(exchange({ item: '# Counts', meta: { chapter: '1-counts' } }), ctx)
    await target.write(exchange({ item: '# Commas', meta: { chapter: '1-commas' } }), ctx)
    await target.close(ctx)

    expect(readFileSync(join(dir, 'chapter1-counts.md'), 'utf-8')).toBe('# Counts')
    expect(readFileSync(join(dir, 'chapter1-commas.md'), 'utf-8')).toBe('# Commas')
  })

  it.each([
    ['a traversal', '../../pwned'],
    ['a separator', 'a/b'],
    ['an empty string', ''],
  ])('rejects a meta.chapter routing key with %s', async (_label, chapter) => {
    const dir = join(tempDir, 'routes')
    const target = createMdTarget<string>(uri(dir))
    await target.open(ctx)
    await expect(target.write(exchange({ item: 'x', meta: { chapter } }), ctx)).rejects.toThrow(
      /meta\.chapter must be/,
    )
    await target.close(ctx)

    expect(existsSync(join(tempDir, 'pwned.md'))).toBe(false)
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
  })
})

describe('md target — file mode sidecar lifecycle', () => {
  let tempDir: string
  let filePath: string
  let ctx: TargetContext

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'md-sidecar-'))
    filePath = join(tempDir, 'out.md')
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

  const openFileTarget = async () => {
    const uri: ParsedUri = {
      raw: `md://${filePath}`,
      scheme: 'md',
      host: filePath,
      path: filePath,
      query: {},
      fragment: '',
    }
    const target = createMdTarget<string>(uri)
    await target.open(ctx)
    return target
  }

  it('removes the offsets sidecar on close after a checkpoint', async () => {
    const target = await openFileTarget()
    await target.write(exchange({ item: '# One', meta: {} }), ctx)
    await target.checkpoint?.({ run: ctx.run })
    await target.close(ctx)

    expect(readdirSync(tempDir)).toEqual(['out.md'])
  })

  it('a checkpoint racing close never leaves an orphaned sidecar', async () => {
    const target = await openFileTarget()
    await target.write(exchange({ item: '# One', meta: {} }), ctx)
    // The runner clamps cursors from a scheduled persist while close() commits: the
    // checkpoint promise is deliberately not awaited before close, so its sidecar
    // write interleaves with the unlink. close() must win.
    const racing = target.checkpoint?.({ run: ctx.run })
    await target.close(ctx)
    await racing

    expect(readdirSync(tempDir)).toEqual(['out.md'])
  })

  it('a checkpoint arriving after close started skips the sidecar write', async () => {
    const target = await openFileTarget()
    await target.write(exchange({ item: '# One', meta: {} }), ctx)
    const closed = target.close(ctx)
    const late = target.checkpoint?.({ run: ctx.run })
    await closed
    await late

    expect(readdirSync(tempDir)).toEqual(['out.md'])
  })
})
