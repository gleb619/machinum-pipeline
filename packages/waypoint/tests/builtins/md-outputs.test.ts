import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Exchange, ExchangeMeta, ParsedUri, TargetContext } from '@mt/core'
import { createConsoleLogger, toExchange } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMdTarget } from '../../src/md.js'

import '../../src/md.js'

let exchangeSeq = 0

/** Build a full Exchange literal from the loose `{ item, meta }` shape the target reads. */
function exchange<T>(input: { item: T; meta?: ExchangeMeta }): Exchange<T> {
  exchangeSeq += 1
  return toExchange({ id: `e${exchangeSeq}`, item: input.item, meta: input.meta ?? {} })
}

describe('md target — mdOutputs intents', () => {
  let tempDir: string
  let ctx: TargetContext

  const uri = (path = './chapters'): ParsedUri => ({
    raw: `md://${path}`,
    scheme: 'md',
    host: path,
    path,
    query: {},
    fragment: '',
  })

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'md-intent-'))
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

  it('resolves a relative root against project.root, not process.cwd()', async () => {
    const target = createMdTarget<string>(uri())
    await target.open(ctx)
    await target.write(
      exchange({
        item: 'x',
        meta: { mdOutputs: [{ name: 'a', subdir: 'schema', filename: 'a.md', content: 'A' }] },
      }),
      ctx,
    )
    await target.close(ctx)

    expect(readFileSync(join(tempDir, 'chapters', 'schema', 'a.md'), 'utf-8')).toBe('A')
  })

  it('wins over the default chapter numbering', async () => {
    const target = createMdTarget<string>(uri())
    await target.open(ctx)
    await target.write(
      exchange({
        item: 'should be ignored',
        meta: {
          chapterNum: 3,
          mdOutputs: [{ name: 'tagged', subdir: 'tagged', filename: 'chapter3.md', content: 'T' }],
        },
      }),
      ctx,
    )
    await target.close(ctx)

    expect(readFileSync(join(tempDir, 'chapters', 'tagged', 'chapter3.md'), 'utf-8')).toBe('T')
    expect(existsSync(join(tempDir, 'chapters', 'chapter3.md'))).toBe(false)
  })

  it('treats subdir "" as the target root', async () => {
    const target = createMdTarget<string>(uri())
    await target.open(ctx)
    await target.write(
      exchange({
        item: 'x',
        meta: { mdOutputs: [{ name: 'a', filename: 'a.md', content: 'A' }] },
      }),
      ctx,
    )
    await target.close(ctx)

    expect(readFileSync(join(tempDir, 'chapters', 'a.md'), 'utf-8')).toBe('A')
  })

  it('applies waypoint.md.defaultFolder to the root', async () => {
    ctx = {
      run: {
        runId: 'run-1',
        global: {
          project: { name: 'test', root: tempDir },
          settings: { 'waypoint.md.defaultFolder': 'out' },
        },
      },
    } as unknown as TargetContext

    // defaultFolder only applies to bare directory names (no separator)
    const target = createMdTarget<string>(uri('chapters'))
    await target.open(ctx)
    await target.write(
      exchange({
        item: 'x',
        meta: { mdOutputs: [{ name: 'a', subdir: 'schema', filename: 'a.md', content: 'A' }] },
      }),
      ctx,
    )
    await target.close(ctx)

    expect(readFileSync(join(tempDir, 'out', 'chapters', 'schema', 'a.md'), 'utf-8')).toBe('A')
  })

  it('rejects an absolute subdir', async () => {
    const target = createMdTarget<string>(uri())
    await target.open(ctx)
    await expect(
      target.write(
        exchange({
          item: 'x',
          meta: {
            mdOutputs: [{ name: 'evil', subdir: '/etc', filename: 'a.md', content: 'A' }],
          },
        }),
        ctx,
      ),
    ).rejects.toThrow(/subdir must be relative/)
  })

  it('rejects a subdir that escapes the root', async () => {
    const target = createMdTarget<string>(uri())
    await target.open(ctx)
    await expect(
      target.write(
        exchange({
          item: 'x',
          meta: {
            mdOutputs: [{ name: 'evil', subdir: '../escape', filename: 'a.md', content: 'A' }],
          },
        }),
        ctx,
      ),
    ).rejects.toThrow(/must not escape/)
  })

  it('rejects a filename containing a separator', async () => {
    const target = createMdTarget<string>(uri())
    await target.open(ctx)
    await expect(
      target.write(
        exchange({
          item: 'x',
          meta: {
            mdOutputs: [{ name: 'evil', filename: '../a.md', content: 'A' }],
          },
        }),
        ctx,
      ),
    ).rejects.toThrow(/filename must be a basename/)
  })

  it('still accepts the deprecated dir field as a subdir', async () => {
    const target = createMdTarget<string>(uri())
    await target.open(ctx)
    await target.write(
      exchange({
        item: 'x',
        meta: { mdOutputs: [{ name: 'legacy', dir: 'legacy', filename: 'a.md', content: 'A' }] },
      }),
      ctx,
    )
    await target.close(ctx)

    expect(readFileSync(join(tempDir, 'chapters', 'legacy', 'a.md'), 'utf-8')).toBe('A')
  })

  it('warns when two intents in one envelope claim the same path', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const warnCtx = {
      run: {
        runId: 'run-1',
        global: { project: { name: 'test', root: tempDir }, settings: {} },
        logger: createConsoleLogger(),
      },
    } as unknown as TargetContext
    const target = createMdTarget<string>(uri())
    await target.open(warnCtx)
    await target.write(
      exchange({
        item: 'x',
        meta: {
          mdOutputs: [
            { name: 'first', subdir: 'dup', filename: 'a.md', content: 'one' },
            { name: 'second', subdir: 'dup', filename: 'a.md', content: 'two' },
          ],
        },
      }),
      warnCtx,
    )
    await target.close(warnCtx)

    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[WARN\] \[md\] outputs 'first' and 'second'/,
      ),
    )
    warn.mockRestore()
    expect(readFileSync(join(tempDir, 'chapters', 'dup', 'a.md'), 'utf-8')).toBe('two')
  })

  it('rejects non-empty mdOutputs intents in file mode', async () => {
    const filePath = join(tempDir, 'out.md')
    const parsed = uri(filePath)
    const target = createMdTarget<string>(parsed)
    await target.open(ctx)

    await expect(
      target.write(
        exchange({
          item: '# Chapter',
          meta: {
            mdOutputs: [{ name: 'intro', filename: 'intro.md', content: '# Intro' }],
          },
        }),
        ctx,
      ),
    ).rejects.toThrow(
      new RegExp(
        [
          `md target '${parsed.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}': `,
          'file mode cannot be combined with mdOutputs intents \\(intro\\)',
        ].join(''),
      ),
    )

    // Nothing was written: the rejected envelope contributed no content, and the
    // intent content was not silently dropped into some other file.
    await target.close(ctx)
    expect(readFileSync(filePath, 'utf-8')).toBe('')
    expect(existsSync(join(tempDir, 'intro.md'))).toBe(false)
  })
})
