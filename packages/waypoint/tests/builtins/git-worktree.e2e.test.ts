import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type GlobalContext, Runner, definePipeline } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Register builtins on import
import '../../src/git-worktree.js'
import '../../src/jsonl.js'

// Real `git worktree` add/commit/rebase/merge through a full Runner pass:
// the 5 s default times out when the host is loaded.
describe('UC024/UC025 — git:// worktree + commit=on-close (e2e)', { timeout: 60_000 }, () => {
  let repoRoot: string

  function git(args: string[], cwd = repoRoot): string {
    return execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim()
  }

  function globalContext(): GlobalContext {
    return {
      project: { name: 'git-worktree-e2e', root: repoRoot },
      defaults: {
        retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
        onError: 'fail-run',
        concurrency: 1,
      },
      settings: {},
      env: {},
    }
  }

  function pipeline(branch: string, targetQuery = '') {
    return definePipeline({ id: `uc024-025-${branch}` })
      .from(`git://./input.jsonl?via=jsonl&branch=${branch}&root=${repoRoot}`)
      .to(
        `git://./output.jsonl?via=jsonl&branch=${branch}&commit=on-close&root=${repoRoot}${targetQuery}`,
      )
  }

  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'mt-gw-e2e-'))
    git(['init'])
    git(['config', 'user.email', 'test@test.com'])
    git(['config', 'user.name', 'Test User'])
    writeFileSync(join(repoRoot, 'input.jsonl'), '{"item":{"n":1}}\n{"item":{"n":2}}\n')
    git(['add', 'input.jsonl'])
    git(['commit', '-m', 'seed input'])
    try {
      git(['checkout', '-b', 'main'])
    } catch {
      git(['branch', '-m', 'main'])
    }
  })

  afterEach(() => {
    try {
      rmSync(repoRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('runs git→git in an isolated worktree and fast-forwards one output-only commit', async () => {
    // Stray untracked file in the operator checkout: must survive untouched and
    // must never be swept into the run's commit.
    writeFileSync(join(repoRoot, 'stray.txt'), 'untracked wip')
    const headBefore = git(['rev-parse', 'HEAD'])
    const inputBefore = readFileSync(join(repoRoot, 'input.jsonl'), 'utf-8')

    const runner = new Runner(pipeline('wt-demo'), globalContext())
    await runner.start()

    // Exactly one new commit on main, touching only the target output path.
    expect(git(['rev-list', `${headBefore}..HEAD`, '--count'])).toBe('1')
    expect(git(['diff', '--name-only', `${headBefore}..HEAD`])).toBe('output.jsonl')

    // Output landed in the main checkout with both items; input is untouched.
    expect(readFileSync(join(repoRoot, 'output.jsonl'), 'utf-8').trim().split('\n')).toHaveLength(2)
    expect(readFileSync(join(repoRoot, 'input.jsonl'), 'utf-8')).toBe(inputBefore)

    // Isolation: operator checkout state preserved — still on main, tracked tree
    // clean, stray file still untracked, worktree removed, merged branch deleted.
    expect(git(['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('main')
    expect(git(['status', '--porcelain', '--untracked-files=no'])).toBe('')
    expect(readFileSync(join(repoRoot, 'stray.txt'), 'utf-8')).toBe('untracked wip')
    expect(existsSync(join(repoRoot, 'worktrees', 'wt-demo'))).toBe(false)
    expect(git(['branch', '--list', 'wt-demo'])).toBe('')
  })

  it('keeps the worktree branch with exactly one output-only commit when the merge is skipped', async () => {
    // Operator on a side branch: the fast-forward into main must be skipped and
    // the run's branch kept for manual merge (UC024 — master files untouched).
    git(['checkout', '-b', 'side'])
    const headBefore = git(['rev-parse', 'HEAD'])

    const runner = new Runner(pipeline('wt-keep', '&base=main'), globalContext())
    await runner.start()

    // Operator checkout untouched: still on side, no output file, clean tree.
    expect(git(['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('side')
    expect(existsSync(join(repoRoot, 'output.jsonl'))).toBe(false)
    expect(git(['status', '--porcelain', '--untracked-files=no'])).toBe('')
    expect(existsSync(join(repoRoot, 'worktrees', 'wt-keep'))).toBe(false)

    // The kept branch carries exactly one commit over the base, output path only.
    expect(git(['rev-list', `${headBefore}..wt-keep`, '--count'])).toBe('1')
    expect(git(['diff', '--name-only', `${headBefore}..wt-keep`])).toBe('output.jsonl')
    expect(git(['merge-base', 'main', 'wt-keep'])).toBe(headBefore)
  })
})
