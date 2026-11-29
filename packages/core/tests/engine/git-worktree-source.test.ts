import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitWorktreeSource } from '../../src/engine/git-worktree-source.js'
import { createWorktree } from '../../src/engine/git-worktree.js'
import { itemOf, toExchange } from '../../src/exchange.js'
import type { Envelope, Source, SourceContext } from '../../src/types.js'
import { makeSourceContext, mockSource, setupGitRepo } from './git-worktree-helpers.js'

describe('GitWorktreeSource', () => {
  let repoRoot: string
  let worktreePath: string

  beforeEach(async () => {
    repoRoot = mkdtempSync(join(tmpdir(), 'test-gwtsrc-'))
    setupGitRepo(repoRoot)
    worktreePath = await createWorktree(repoRoot, 'src-branch')
  })

  afterEach(() => {
    try {
      rmSync(repoRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('delegates start() to the inner source without changing cwd', async () => {
    const inner = mockSource([toExchange({ id: 'ex-test', item: 'hello', meta: {} })])
    const wrapper = new GitWorktreeSource(inner, worktreePath)

    const chdirSpy = vi.spyOn(process, 'chdir')
    const ctx = makeSourceContext()
    const originalCwd = process.cwd()
    const results: Envelope<string>[] = []
    for await (const env of wrapper.start(ctx)) {
      results.push(env as Envelope<string>)
      expect(process.cwd()).toBe(originalCwd)
    }

    expect(results).toHaveLength(1)
    expect(results[0] && itemOf(results[0])).toBe('hello')
    expect(process.cwd()).toBe(originalCwd)
    expect(chdirSpy).not.toHaveBeenCalled()
    chdirSpy.mockRestore()
  })

  it('delegates resume() to the inner source without changing cwd', async () => {
    const inner = mockSource([toExchange({ id: 'ex-test', item: 'resumed', meta: {} })])
    const wrapper = new GitWorktreeSource(inner, worktreePath)

    const chdirSpy = vi.spyOn(process, 'chdir')
    const ctx = makeSourceContext()
    const originalCwd = process.cwd()
    const results: Envelope<string>[] = []
    if (!wrapper.resume) throw new Error('resume not supported')
    for await (const env of wrapper.resume(ctx, { offset: 0 })) {
      results.push(env as Envelope<string>)
      expect(process.cwd()).toBe(originalCwd)
    }

    expect(results).toHaveLength(1)
    expect(results[0] && itemOf(results[0])).toBe('resumed')
    expect(process.cwd()).toBe(originalCwd)
    expect(chdirSpy).not.toHaveBeenCalled()
    chdirSpy.mockRestore()
  })

  it('throws from resume() when inner source does not support resume', async () => {
    const inner: Source<string> = {
      uri: 'mock://no-resume',
      lifestyle: 'long-lived',
      async *start(_ctx: SourceContext) {
        yield { item: 'x', meta: {} }
      },
      // no resume()
    }
    const wrapper = new GitWorktreeSource(inner, worktreePath)

    await expect(
      (async () => {
        if (!wrapper.resume) throw new Error('resume not supported')
        for await (const _ of wrapper.resume(makeSourceContext(), {})) {
          /* noop */
        }
      })(),
    ).rejects.toThrow(/does not support resume/)
  })

  it('does not change cwd even if inner source throws', async () => {
    const inner: Source<string> = {
      uri: 'mock://fail',
      lifestyle: 'long-lived',
      async *start(_ctx: SourceContext) {
        yield { item: 'before', meta: {} }
        throw new Error('inner source boom')
      },
    }
    const wrapper = new GitWorktreeSource(inner, worktreePath)
    const originalCwd = process.cwd()
    const chdirSpy = vi.spyOn(process, 'chdir')

    await expect(
      (async () => {
        for await (const _ of wrapper.start(makeSourceContext())) {
          /* noop */
        }
      })(),
    ).rejects.toThrow('inner source boom')

    expect(process.cwd()).toBe(originalCwd)
    expect(chdirSpy).not.toHaveBeenCalled()
    chdirSpy.mockRestore()
  })

  it('keeps process.cwd() unchanged between yields', async () => {
    const inner: Source<string> = {
      uri: 'mock://yielder',
      lifestyle: 'long-lived',
      async *start(_ctx: SourceContext): AsyncIterable<Envelope<string>> {
        yield toExchange({ id: 'ex-test', item: 'a', meta: {} })
        yield toExchange({ id: 'ex-test', item: 'b', meta: {} })
        yield toExchange({ id: 'ex-test', item: 'c', meta: {} })
      },
    }
    const wrapper = new GitWorktreeSource(inner, worktreePath)
    const originalCwd = process.cwd()
    const chdirSpy = vi.spyOn(process, 'chdir')
    const ctx = makeSourceContext()
    let count = 0
    for await (const _ of wrapper.start(ctx)) {
      count++
      expect(process.cwd()).toBe(originalCwd)
    }
    expect(count).toBe(3)
    expect(process.cwd()).toBe(originalCwd)
    expect(chdirSpy).not.toHaveBeenCalled()
    chdirSpy.mockRestore()
  })

  it('exposes the inner uri verbatim (lossless round-trip for the DSL/Runner)', () => {
    const inner = mockSource([])
    const wrapper = new GitWorktreeSource(inner, worktreePath)
    expect(wrapper.uri).toBe(inner.uri)
  })

  it('exposes the inner source lifestyle', () => {
    const inner = mockSource([], 'resumable')
    const wrapper = new GitWorktreeSource(inner, worktreePath)
    expect(wrapper.lifestyle).toBe('resumable')
  })
})
