import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Envelope, ExchangeInput, ParsedUri, SourceContext } from '@mt/core'
import { itemOf, toExchange } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createChapterInputSource } from '../src/chapter-input.js'
import {
  DISCOVERY_CACHE_LIMIT,
  discoveryCacheSize,
  discoveryCacheStats,
  readFileCached,
  resetDiscoveryCache,
} from '../src/discovery-cache.js'
import { createMdSource } from '../src/md.js'

/**
 * Discovery cache: a repeated source resolution must not re-walk the tree or re-read
 * the files, an mtime bump must invalidate one entry, and the LRU must stay capped.
 */

function uriFor(scheme: string, path: string): ParsedUri {
  return { scheme, raw: `${scheme}://${path}`, host: path, path, query: {}, fragment: '' }
}

function sourceCtx(root: string): SourceContext {
  return {
    run: { global: { project: { name: 'test', root }, settings: {}, env: {} } },
  } as unknown as SourceContext
}

async function collect(
  iterable: AsyncIterable<ExchangeInput<string>>,
): Promise<Envelope<string>[]> {
  const out: Envelope<string>[] = []
  for await (const env of iterable) out.push(toExchange(env))
  return out
}

/** Push a timestamp past the file's current one so the cache key must change. */
function bumpMtime(path: string): void {
  const future = new Date(Date.now() + 5000)
  utimesSync(path, future, future)
}

describe('discovery cache', () => {
  let dir: string
  let ctx: SourceContext

  beforeEach(() => {
    resetDiscoveryCache()
    dir = mkdtempSync(join(tmpdir(), 'discovery-cache-'))
    ctx = sourceCtx(dir)
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    resetDiscoveryCache()
  })

  it('reads every md file once across repeated resolutions', async () => {
    for (let n = 1; n <= 5; n++) writeFileSync(join(dir, `chapter${n}.md`), `# Chapter ${n}`)
    const source = createMdSource<string>(uriFor('md', dir))

    expect(await collect(source.start(ctx))).toHaveLength(5)
    expect(await collect(source.start(ctx))).toHaveLength(5)

    expect(discoveryCacheStats()).toEqual({
      fileReads: 5,
      fileHits: 5,
      directoryReads: 1,
      directoryHits: 1,
    })
  })

  it('re-reads a file whose mtime moved between resolutions', async () => {
    const file = join(dir, 'chapter1.md')
    writeFileSync(file, 'old content')
    const source = createMdSource<string>(uriFor('md', dir))

    const before = await collect(source.start(ctx))
    expect(before[0] && itemOf(before[0])).toBe('old content')

    writeFileSync(file, 'new content')
    bumpMtime(file)

    const after = await collect(source.start(ctx))
    expect(after[0] && itemOf(after[0])).toBe('new content')
  })

  it('discovers a file added between chapter resolutions', async () => {
    writeFileSync(join(dir, 'chapter1.md'), '# Chapter 1')
    const source = createChapterInputSource<string>(uriFor('chapter', dir))

    expect(await collect(source.start(ctx))).toHaveLength(1)

    writeFileSync(join(dir, 'chapter2.md'), '# Chapter 2')
    bumpMtime(dir)

    expect(await collect(source.start(ctx))).toHaveLength(2)
  })

  it('reads each chapter once across repeated resolutions', async () => {
    for (let n = 1; n <= 4; n++) writeFileSync(join(dir, `chapter${n}.md`), `# Chapter ${n}`)
    const source = createChapterInputSource<string>(uriFor('chapter', dir))

    expect(await collect(source.start(ctx))).toHaveLength(4)
    expect(await collect(source.start(ctx))).toHaveLength(4)

    expect(discoveryCacheStats()).toEqual({
      fileReads: 4,
      fileHits: 4,
      directoryReads: 1,
      directoryHits: 1,
    })
  })

  it('never holds more entries than the cap', async () => {
    const files = DISCOVERY_CACHE_LIMIT + 8
    for (let n = 0; n < files; n++) writeFileSync(join(dir, `file${n}.md`), 'x')

    for (let n = 0; n < files; n++) await readFileCached(join(dir, `file${n}.md`))

    expect(discoveryCacheSize()).toBe(DISCOVERY_CACHE_LIMIT)
  })
})
