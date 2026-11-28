import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ToolContext } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveChaptersDir } from '../src/core/chapters-uri.js'

const tempDirs: string[] = []
const noop = () => {}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-chapters-uri-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function ctxWith(root: string, uris: Record<string, string> = {}): ToolContext {
  return {
    run: {
      global: { env: {}, project: { name: 'test', root }, settings: { uris } },
      logger: { info: noop, warn: noop, error: noop, debug: noop },
    },
  } as unknown as ToolContext
}

describe('resolveChaptersDir', () => {
  it('lets chaptersDir win over chaptersUri', () => {
    const root = tempDir()
    expect(
      resolveChaptersDir(ctxWith(root, { chapters: 'md://./chapters' }), {
        chaptersDir: '/explicit/chapters',
        chaptersUri: '@chapters',
      }),
    ).toBe('/explicit/chapters')
  })

  it('expands the @chapters alias and anchors it at project.root', () => {
    const root = tempDir()
    expect(resolveChaptersDir(ctxWith(root, { chapters: 'md://./book/chapters' }))).toBe(
      join(root, 'book', 'chapters'),
    )
  })

  it('defaults to @chapters', () => {
    const root = tempDir()
    expect(resolveChaptersDir(ctxWith(root, { chapters: 'md://./chapters' }))).toBe(
      join(root, 'chapters'),
    )
  })

  it('anchors a plain relative path at project.root', () => {
    const root = tempDir()
    expect(resolveChaptersDir(ctxWith(root), { chaptersUri: './chapters' })).toBe(
      join(root, 'chapters'),
    )
  })

  it('keeps an absolute path from a URI', () => {
    const root = tempDir()
    expect(resolveChaptersDir(ctxWith(root), { chaptersUri: 'md:///srv/chapters' })).toBe(
      '/srv/chapters',
    )
  })

  it('throws an actionable error for an unknown alias', () => {
    const root = tempDir()
    expect(() => resolveChaptersDir(ctxWith(root), { chaptersUri: '@missing' })).toThrow(
      /cannot resolve chapters URI '@missing'.*chaptersDir/,
    )
  })
})
