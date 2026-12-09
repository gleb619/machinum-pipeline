import { execSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createWorktree,
  getRepoRoot,
  mergeWorktreeToMain,
  removeWorktree,
} from '../../src/engine/git-worktree.js'
import { autoCommit, execGit } from '../../src/engine/git.js'
import { setupGitRepo } from './git-worktree-helpers.js'

// Each test spawns ~25 real `git` processes: a few ms each with a warm page cache,
// but 300ms+ under `pnpm test` parallelism, which alone pushes one test past the 5s
// default. Nothing here waits on a lock, so widen both bounds instead of retrying.
describe('git-worktree engine', { timeout: 90_000 }, () => {
  let repoRoot: string

  // The hook runs `setupGitRepo`, which is itself a handful of git spawns on the
  // same cold/laden process path; the 10s hook default would fail with the same
  // "timed out" message the tests used to.
  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'test-git-worktree-'))
    setupGitRepo(repoRoot)
  }, 30_000)

  afterEach(() => {
    try {
      rmSync(repoRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    } catch {
      /* ignore */
    }
  }, 30_000)

  // -- getRepoRoot ----------------------------------------------------------

  describe('getRepoRoot', () => {
    it('returns the repo root when called from repo root', async () => {
      const root = await getRepoRoot(repoRoot)
      expect(root).toBe(repoRoot)
    })

    it('returns the repo root when called from a subdirectory', async () => {
      const subdir = join(repoRoot, 'deep', 'nested')
      execSync(`mkdir -p "${subdir}"`)
      const root = await getRepoRoot(subdir)
      expect(root).toBe(repoRoot)
    })

    it('throws when called outside any git repo', async () => {
      await expect(getRepoRoot('/tmp')).rejects.toThrow(/Failed to find git repo root/)
    })
  })

  // -- createWorktree -------------------------------------------------------

  describe('createWorktree', () => {
    it('creates a new worktree directory at repoRoot/worktrees/<branch>', async () => {
      const path = await createWorktree(repoRoot, 'feature-x')
      const expected = join(repoRoot, 'worktrees', 'feature-x')
      expect(path).toBe(expected)
      expect(existsSync(expected)).toBe(true)
      // Should have a .git file (not directory) pointing back to main repo
      expect(existsSync(join(expected, '.git'))).toBe(true)
    })

    it('creates the worktree in detached HEAD state', async () => {
      const path = await createWorktree(repoRoot, 'detached-test')
      const result = await execGit(path, ['rev-parse', '--abbrev-ref', 'HEAD'])
      expect(result.stdout.trim()).toBe('HEAD')
    })

    it('throws when branch name contains path traversal', async () => {
      // git should reject invalid ref names
      await expect(createWorktree(repoRoot, '../../../etc')).rejects.toThrow(
        /Failed to create worktree/,
      )
    })

    it('creates worktree at the HEAD commit of main', async () => {
      const mainHead = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()
      const worktreePath = await createWorktree(repoRoot, 'at-head')
      const wtHead = (await execGit(worktreePath, ['rev-parse', 'HEAD'])).stdout.trim()
      expect(wtHead).toBe(mainHead)
    })
  })

  // -- removeWorktree -------------------------------------------------------

  describe('removeWorktree', () => {
    it('removes the worktree directory', async () => {
      const path = await createWorktree(repoRoot, 'to-remove')
      expect(existsSync(path)).toBe(true)
      await removeWorktree(path)
      expect(existsSync(path)).toBe(false)
    })

    it('cleans up git worktree metadata (no longer listed)', async () => {
      const path = await createWorktree(repoRoot, 'cleanup-test')
      await removeWorktree(path)
      const list = await execGit(repoRoot, ['worktree', 'list', '--porcelain'])
      // Main worktree should still be there, but cleanup-test should not
      expect(list.stdout).not.toContain('cleanup-test')
    })

    it('throws for non-existent worktree path', async () => {
      await expect(removeWorktree('/tmp/nonexistent-worktree-99999')).rejects.toThrow(
        /Failed to remove worktree/,
      )
    })
  })

  // -- mergeWorktreeToMain --------------------------------------------------

  describe('mergeWorktreeToMain', { timeout: 90_000 }, () => {
    it('throws when worktree is in detached HEAD state', async () => {
      const wtPath = await createWorktree(repoRoot, 'detached-merge')
      await expect(mergeWorktreeToMain(repoRoot, wtPath)).rejects.toThrow(/detached HEAD/)
    })

    it('rebases + fast-forward merges worktree branch into main and deletes branch', async () => {
      // Create worktree, then create a named branch inside it
      const wtPath = await createWorktree(repoRoot, 'feature-ff')
      // Create a branch from current detached HEAD
      await execGit(wtPath, ['checkout', '-b', 'feature-ff'])
      // Make a change and commit in the worktree
      writeFileSync(join(wtPath, 'feature.txt'), 'feature work')
      await autoCommit(wtPath, 'feat: add feature.txt')

      // Record the feature commit hash
      const featureHead = (await execGit(wtPath, ['rev-parse', 'HEAD'])).stdout.trim()

      // Merge to main
      await mergeWorktreeToMain(repoRoot, wtPath)

      // Verify main is now at the feature commit
      const mainHead = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()
      expect(mainHead).toBe(featureHead)

      // Verify the feature branch was deleted
      const branches = (await execGit(repoRoot, ['branch'])).stdout
      expect(branches).not.toContain('feature-ff')

      // Verify the file exists on main
      expect(existsSync(join(repoRoot, 'feature.txt'))).toBe(true)
      expect(readFileSync(join(repoRoot, 'feature.txt'), 'utf-8')).toBe('feature work')
    })

    it('throws on merge conflict (base branch diverged from worktree)', async () => {
      // Create worktree with a branch
      const wtPath = await createWorktree(repoRoot, 'conflict-br')
      await execGit(wtPath, ['checkout', '-b', 'conflict-br'])
      writeFileSync(join(wtPath, 'conflict.txt'), 'from worktree')
      await autoCommit(wtPath, 'worktree change')

      // Meanwhile, change the same file on main
      execSync('git checkout main', { cwd: repoRoot })
      writeFileSync(join(repoRoot, 'conflict.txt'), 'from main')
      execSync('git add conflict.txt', { cwd: repoRoot })
      execSync('git commit -m "main change"', { cwd: repoRoot })

      await expect(mergeWorktreeToMain(repoRoot, wtPath)).rejects.toThrow(/Failed to rebase/)
    })

    it('does not rewrite base history when the base moved after worktree creation', async () => {
      const initialSha = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()

      // Worktree branch with a commit
      const wtPath = await createWorktree(repoRoot, 'mv-feature')
      await execGit(wtPath, ['checkout', '-b', 'mv-feature'])
      writeFileSync(join(wtPath, 'mv.txt'), 'worktree work')
      await autoCommit(wtPath, 'feat: mv')

      // Main moves forward after the worktree was created
      writeFileSync(join(repoRoot, 'main-advance.txt'), 'main advance')
      execSync('git add main-advance.txt', { cwd: repoRoot })
      execSync('git commit -m "main advance"', { cwd: repoRoot })
      const mainHeadBefore = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()

      const result = await mergeWorktreeToMain(repoRoot, wtPath)
      expect(result.merged).toBe(true)
      expect(result.base).toBe('main')

      // Pre-existing main commits keep their SHAs; the mt commit sits on top
      expect((await execGit(repoRoot, ['rev-parse', 'HEAD~2'])).stdout.trim()).toBe(initialSha)
      expect((await execGit(repoRoot, ['rev-parse', 'HEAD~1'])).stdout.trim()).toBe(mainHeadBefore)
      expect(existsSync(join(repoRoot, 'mv.txt'))).toBe(true)
    })

    it('works when the repo default branch is master', async () => {
      // setupGitRepo leaves a stale 'master' branch next to 'main' (git init default);
      // repoint master at main, switch to it, and drop main entirely.
      execSync('git branch -f master main', { cwd: repoRoot })
      execSync('git checkout master', { cwd: repoRoot })
      execSync('git branch -D main', { cwd: repoRoot })

      const wtPath = await createWorktree(repoRoot, 'ms-feature')
      await execGit(wtPath, ['checkout', '-b', 'ms-feature'])
      writeFileSync(join(wtPath, 'ms.txt'), 'ms work')
      await autoCommit(wtPath, 'feat: ms')
      const wtHead = (await execGit(wtPath, ['rev-parse', 'HEAD'])).stdout.trim()

      const result = await mergeWorktreeToMain(repoRoot, wtPath)
      expect(result.merged).toBe(true)
      expect(result.base).toBe('master')

      expect((await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()).toBe(wtHead)
      expect(existsSync(join(repoRoot, 'ms.txt'))).toBe(true)

      // Branch was merged and deleted
      const branches = (await execGit(repoRoot, ['branch'])).stdout
      expect(branches).not.toContain('ms-feature')
    })

    it('keeps the mt branch and reports unmerged when the operator is on another branch with a dirty tree', async () => {
      const wtPath = await createWorktree(repoRoot, 'keep-feature')
      await execGit(wtPath, ['checkout', '-b', 'keep-feature'])
      writeFileSync(join(wtPath, 'keep.txt'), 'keep work')
      await autoCommit(wtPath, 'feat: keep')

      // Operator switches to another branch and dirties a tracked file
      execSync('git checkout -b side-branch', { cwd: repoRoot })
      writeFileSync(join(repoRoot, 'initial.txt'), 'wip')

      const result = await mergeWorktreeToMain(repoRoot, wtPath)
      expect(result.merged).toBe(false)
      expect(result.branch).toBe('keep-feature')
      expect(result.reason).toContain('keep-feature')

      // Operator's checkout is untouched
      const current = (await execGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
      expect(current).toBe('side-branch')
      expect(readFileSync(join(repoRoot, 'initial.txt'), 'utf-8')).toBe('wip')

      // The mt branch is kept, main is untouched
      const branches = (await execGit(repoRoot, ['branch'])).stdout
      expect(branches).toContain('keep-feature')
      expect(existsSync(join(repoRoot, 'keep.txt'))).toBe(false)
    })

    it('leaves the mt branch unmerged when the base branch is checked out but the tree is dirty', async () => {
      const mainHead = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()

      const wtPath = await createWorktree(repoRoot, 'dirty-feature')
      await execGit(wtPath, ['checkout', '-b', 'dirty-feature'])
      writeFileSync(join(wtPath, 'dirty.txt'), 'dirty work')
      await autoCommit(wtPath, 'feat: dirty')

      // Operator stays on main but dirties a tracked file
      writeFileSync(join(repoRoot, 'initial.txt'), 'wip')

      const result = await mergeWorktreeToMain(repoRoot, wtPath)
      expect(result.merged).toBe(false)
      expect(result.branch).toBe('dirty-feature')
      expect(result.reason).toContain('dirty')

      // Main untouched, mt branch kept, dirty file intact
      expect((await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()).toBe(mainHead)
      expect(readFileSync(join(repoRoot, 'initial.txt'), 'utf-8')).toBe('wip')
      const branches = (await execGit(repoRoot, ['branch'])).stdout
      expect(branches).toContain('dirty-feature')
      expect(existsSync(join(repoRoot, 'dirty.txt'))).toBe(false)
    })

    it('honours the base override option', async () => {
      execSync('git checkout -b release', { cwd: repoRoot })
      const releaseHead = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()

      const wtPath = await createWorktree(repoRoot, 'rel-feature')
      await execGit(wtPath, ['checkout', '-b', 'rel-feature'])
      writeFileSync(join(wtPath, 'rel.txt'), 'rel work')
      await autoCommit(wtPath, 'feat: rel')
      const wtHead = (await execGit(wtPath, ['rev-parse', 'HEAD'])).stdout.trim()

      const result = await mergeWorktreeToMain(repoRoot, wtPath, { base: 'release' })
      expect(result.merged).toBe(true)
      expect(result.base).toBe('release')

      // release fast-forwarded to the worktree commit; main untouched
      expect((await execGit(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()).toBe(wtHead)
      expect((await execGit(repoRoot, ['rev-parse', 'main'])).stdout.trim()).toBe(releaseHead)
    })
  })
})
