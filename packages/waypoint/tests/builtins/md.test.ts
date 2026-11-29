import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Envelope, Exchange, ExchangeInput, ParsedUri, SourceContext } from '@mt/core'
import { itemOf, registry, toExchange } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMdSource } from '../../src/md.js'

import '../../src/md.js'

describe('md source', () => {
  let tempDir: string
  let filePath: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'md-test-'))
    filePath = join(tempDir, 'test.md')
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('should read markdown file and yield its contents', async () => {
    const content = '# Hello\n\nThis is a test markdown file.'
    writeFileSync(filePath, content, 'utf-8')

    const uri: ParsedUri = {
      raw: `md://${filePath}`,
      scheme: 'md',
      host: filePath,
      path: filePath,
      query: {},
      fragment: '',
    }

    const source = createMdSource(uri)
    const ctx = {
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    } as unknown as SourceContext
    const results = []
    for await (const env of source.start(ctx)) {
      results.push(toExchange(env))
    }

    expect(results).toHaveLength(1)
    expect(results[0] && itemOf(results[0])).toBe(content)
  })

  it('should support resume by re-reading the file', async () => {
    const content = '# Resume Test'
    writeFileSync(filePath, content, 'utf-8')

    const uri: ParsedUri = {
      raw: `md://${filePath}`,
      scheme: 'md',
      host: filePath,
      path: filePath,
      query: {},
      fragment: '',
    }

    const source = createMdSource(uri)
    const ctx = {
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    } as unknown as SourceContext
    const results = []
    if (!source.resume) throw new Error('resume not supported')
    for await (const env of source.resume(ctx, 0)) {
      results.push(toExchange(env))
    }

    expect(results).toHaveLength(1)
    expect(results[0] && itemOf(results[0])).toBe(content)
  })

  it('should read all .md files from a directory recursively', async () => {
    const subDir = join(tempDir, 'docs', 'guides')
    mkdirSync(subDir, { recursive: true })
    writeFileSync(join(tempDir, 'intro.md'), '# Intro', 'utf-8')
    writeFileSync(join(subDir, 'getting-started.md'), '# Getting Started', 'utf-8')
    writeFileSync(join(subDir, 'advanced.md'), '# Advanced', 'utf-8')

    const uri: ParsedUri = {
      raw: `md://${tempDir}`,
      scheme: 'md',
      host: tempDir,
      path: tempDir,
      query: {},
      fragment: '',
    }

    const source = createMdSource(uri)
    const ctx = {
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    } as unknown as SourceContext
    const results = []
    for await (const env of source.start(ctx)) {
      results.push(toExchange(env))
    }

    expect(results).toHaveLength(3)
    expect(results.map((r) => r.meta?.filePath).sort()).toEqual([
      join(tempDir, 'docs', 'guides', 'advanced.md'),
      join(tempDir, 'docs', 'guides', 'getting-started.md'),
      join(tempDir, 'intro.md'),
    ])
    expect(results[0] && itemOf(results[0])).toBe('# Advanced')
    expect(results[1] && itemOf(results[1])).toBe('# Getting Started')
    expect(results[2] && itemOf(results[2])).toBe('# Intro')
  })
})

describe('md source — ?split=', () => {
  let tempDir: string

  const splitters = (registry as unknown as { splitters: Map<string, unknown> }).splitters
  const fakeSplitter = {
    name: 'md-split-test',
    split(env: Exchange<unknown>): string[] {
      return String(itemOf(env)).split('\n')
    },
  }

  const uri = (path: string, split?: string): ParsedUri => ({
    raw: `md://${path}${split ? `?split=${split}` : ''}`,
    scheme: 'md',
    host: path,
    path,
    query: split ? { split } : {},
    fragment: '',
  })

  const sourceCtx = (): SourceContext =>
    ({
      run: { global: { project: { name: 'test', root: tempDir }, settings: {} } },
    }) as unknown as SourceContext

  async function collect<T>(iterable: AsyncIterable<ExchangeInput<T>>): Promise<Envelope<T>[]> {
    const out: Envelope<T>[] = []
    for await (const env of iterable) out.push(toExchange(env))
    return out
  }

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'md-split-'))
    for (const scheme of ['chunks', 'paragraphs', 'lines']) {
      splitters.delete(scheme)
      registry.registerSplitter(scheme, fakeSplitter)
    }
  })

  afterEach(() => {
    for (const scheme of ['chunks', 'paragraphs', 'lines']) splitters.delete(scheme)
    rmSync(tempDir, { recursive: true, force: true })
  })

  it.each(['chunks', 'paragraphs', 'lines'] as const)(
    'emits split entities for ?split=%s instead of one envelope per file',
    async (split) => {
      const filePath = join(tempDir, 'chapter.md')
      writeFileSync(filePath, '# One\n\n# Two', 'utf-8')

      const results = await collect(createMdSource<string>(uri(filePath, split)).start(sourceCtx()))

      expect(results.map((env) => itemOf(env))).toEqual(['# One', '', '# Two'])
      expect(results.map((env) => env.id)).toEqual([
        `md:${filePath}.0`,
        `md:${filePath}.1`,
        `md:${filePath}.2`,
      ])
      expect(results.every((env) => env.meta?.filePath === filePath)).toBe(true)
      expect(results.every((env) => env.meta?.parentId === `md:${filePath}`)).toBe(true)
    },
  )

  it('keeps resume cursors counting emitted split envelopes', async () => {
    writeFileSync(join(tempDir, 'a.md'), 'a1\na2', 'utf-8')
    writeFileSync(join(tempDir, 'b.md'), 'b1', 'utf-8')

    const source = createMdSource<string>(uri(tempDir, 'lines'))
    if (!source.resume) throw new Error('resume not supported')

    const all = await collect(source.start(sourceCtx()))
    expect(all.map((env) => itemOf(env))).toEqual(['a1', 'a2', 'b1'])

    const tail = await collect(source.resume(sourceCtx(), 2))
    expect(tail.map((env) => itemOf(env))).toEqual(['b1'])
  })

  it('rejects an unknown split value and lists the allowed values', () => {
    expect(() => createMdSource(uri(join(tempDir, 'a.md'), 'sentences'))).toThrow(
      "unknown ?split value 'sentences' (allowed: chunks, paragraphs, lines)",
    )
  })

  it('throws a clear error when the splitter is not registered', async () => {
    splitters.delete('lines')
    const filePath = join(tempDir, 'a.md')
    writeFileSync(filePath, 'one line', 'utf-8')

    await expect(
      collect(createMdSource<string>(uri(filePath, 'lines')).start(sourceCtx())),
    ).rejects.toThrow(/\?split=lines requires a splitter named 'lines'.*@mt\/tools/)
  })
})
