import { execSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitWorktreeTarget, createGitWorktreeTarget } from '../../src/engine/git-worktree-source.js'
import { execGit } from '../../src/engine/git.js'
import { itemOf, toExchange } from '../../src/exchange.js'
import type { Envelope, ParsedUri } from '../../src/types.js'
import { registry } from '../../src/uri.js'
import { makeTargetContext, mockTarget, setupGitRepo } from './git-worktree-helpers.js'

// Real `git worktree` add/commit/merge: the 5 s default times out when the host is loaded.
describe('GitWorktreeTarget', { timeout: 90_000 }, () => {
  let repoRoot: string

  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'test-gwttgt-'))
    setupGitRepo(repoRoot)
  })

  afterEach(() => {
    try {
      rmSync(repoRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('creates worktree on open(), delegates writes, commits+merges on close()', async () => {
    const inner = mockTarget<string>()
    const target = new GitWorktreeTarget(
      inner,
      repoRoot,
      join(repoRoot, 'worktrees', 'tgt-branch'),
      true,
    )
    const ctx = makeTargetContext()

    // Open: should create worktree
    await target.open(ctx)
    const wtPath = join(repoRoot, 'worktrees', 'tgt-branch')
    expect(existsSync(wtPath)).toBe(true)
    expect(inner.opened).toBe(true)

    // Write
    await target.write(toExchange({ id: 'ex-test', item: 'data1', meta: {} }), ctx)
    expect(inner.written).toHaveLength(1)

    // Close: should commit + merge + clean up worktree
    // Need a file change so autoCommit has something to commit
    writeFileSync(join(wtPath, 'output.txt'), 'generated')
    await target.close(ctx)

    expect(inner.closed).toBe(true)
    // Worktree should be removed
    expect(existsSync(wtPath)).toBe(false)
    // Main should have the committed file
    execSync('git checkout main', { cwd: repoRoot })
    expect(existsSync(join(repoRoot, 'output.txt'))).toBe(true)
  })

  it('does NOT commit/merge when commitOnClose is false', async () => {
    const inner = mockTarget<string>()
    const target = new GitWorktreeTarget(
      inner,
      repoRoot,
      join(repoRoot, 'worktrees', 'no-commit-br'),
      false,
    )
    const ctx = makeTargetContext()

    await target.open(ctx)
    const wtPath = join(repoRoot, 'worktrees', 'no-commit-br')
    writeFileSync(join(wtPath, 'discard.txt'), 'should not survive')
    await target.close(ctx)

    expect(inner.closed).toBe(true)
    expect(existsSync(wtPath)).toBe(false)

    // Main should NOT have the file
    execSync('git checkout main', { cwd: repoRoot })
    expect(existsSync(join(repoRoot, 'discard.txt'))).toBe(false)
  })

  it('removes worktree even if close() commit/merge phase fails', async () => {
    // Use commitOnClose=true but don't create a branch —
    // mergeWorktreeToMain will throw on detached HEAD,
    // but worktree cleanup should still happen.
    const inner = mockTarget<string>()
    const target = new GitWorktreeTarget(
      inner,
      repoRoot,
      join(repoRoot, 'worktrees', 'fail-merge-br'),
      true,
    )
    const ctx = makeTargetContext()

    await target.open(ctx)
    const wtPath = join(repoRoot, 'worktrees', 'fail-merge-br')
    // Manually detach HEAD so mergeWorktreeToMain fails (as it requires a branch)
    await execGit(wtPath, ['checkout', '--detach'])
    writeFileSync(join(wtPath, 'some-file.txt'), 'content')
    await target.close(ctx)

    expect(inner.closed).toBe(true)
    expect(existsSync(wtPath)).toBe(false)
    expect(ctx.run.logger.warn).toHaveBeenCalledWith(expect.stringContaining('Commit/merge failed'))
  })

  it('resolves relative inner paths to the worktree for concurrent writes', async () => {
    registry.registerTarget('relative-file', (uri: ParsedUri) => {
      return {
        uri: uri.raw,
        async open() {},
        async write(env: Envelope<string>) {
          writeFileSync(uri.path, `${String(itemOf(env))}\n`, { flag: 'a' })
        },
        async close() {},
      }
    })

    const branchName = 'concurrent-test'
    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: './out.txt',
      query: { via: 'relative-file', branch: branchName, root: repoRoot },
      fragment: '',
      raw: 'git://./out.txt?via=relative-file&branch=concurrent-test',
    }
    const target = createGitWorktreeTarget<string>(uri)
    const originalCwd = process.cwd()
    const chdirSpy = vi.spyOn(process, 'chdir')
    const ctx = makeTargetContext()

    await target.open(ctx)
    const wtPath = join(repoRoot, 'worktrees', branchName)
    expect(existsSync(wtPath)).toBe(true)

    await Promise.all([
      target.write(toExchange({ id: 'ex-test', item: 'a', meta: {} }), ctx),
      target.write(toExchange({ id: 'ex-test', item: 'b', meta: {} }), ctx),
    ])

    const outPath = join(wtPath, 'out.txt')
    expect(existsSync(outPath)).toBe(true)
    const content = readFileSync(outPath, 'utf-8')
    expect(content).toContain('a')
    expect(content).toContain('b')

    await target.close(ctx)

    expect(process.cwd()).toBe(originalCwd)
    expect(chdirSpy).not.toHaveBeenCalled()
    chdirSpy.mockRestore()
  })

  it('throws when write() called before open()', async () => {
    const inner = mockTarget<string>()
    const target = new GitWorktreeTarget(
      inner,
      repoRoot,
      join(repoRoot, 'worktrees', 'no-open-br'),
      true,
    )

    await expect(
      target.write(toExchange({ id: 'ex-test', item: 'x', meta: {} }), makeTargetContext()),
    ).rejects.toThrow(/Target not opened/)
  })

  it('close() is a no-op when not opened', async () => {
    const inner = mockTarget<string>()
    const target = new GitWorktreeTarget(
      inner,
      repoRoot,
      join(repoRoot, 'worktrees', 'not-open-br'),
      true,
    )

    await target.close(makeTargetContext())
    expect(inner.opened).toBe(false)
    expect(inner.closed).toBe(false)
  })

  it('close() reports an unmerged branch as a run warning when the base cannot be updated', async () => {
    // Operator is on another branch with a dirty tree, so the merge must be skipped
    execSync('git checkout -b side', { cwd: repoRoot })
    writeFileSync(join(repoRoot, 'wip.txt'), 'wip')

    const inner = mockTarget<string>()
    const target = new GitWorktreeTarget(
      inner,
      repoRoot,
      join(repoRoot, 'worktrees', 'base-ov'),
      true,
      'main',
    )
    const ctx = makeTargetContext()

    await target.open(ctx)
    const wtPath = join(repoRoot, 'worktrees', 'base-ov')
    writeFileSync(join(wtPath, 'out.txt'), 'generated')
    await target.close(ctx)

    expect(inner.closed).toBe(true)
    expect(existsSync(wtPath)).toBe(false)
    expect(ctx.run.logger.warn).toHaveBeenCalledWith(expect.stringContaining("unmerged: 'base-ov'"))

    // The mt branch is kept in the repo
    const branches = (await execGit(repoRoot, ['branch'])).stdout
    expect(branches).toContain('base-ov')
  })

  it('exposes the inner uri verbatim', () => {
    const inner = mockTarget<string>()
    const target = new GitWorktreeTarget(
      inner,
      repoRoot,
      join(repoRoot, 'worktrees', 'my-branch'),
      true,
    )
    expect(target.uri).toBe(inner.uri)
  })
})
