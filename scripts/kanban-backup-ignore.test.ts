import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')

/** `at compose` leaves this backup untracked in every task worktree (at feedback e8ac932d). */
const KANBAN_BACKUP = 'docs/kanban.md.bak'

/** Git stdout, or `null` when git cannot answer or exits non-zero. */
function gitOutput(args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: rootDir, encoding: 'utf-8', stdio: 'pipe' })
  } catch {
    return null
  }
}

const hasGit = gitOutput(['rev-parse', '--is-inside-work-tree']) !== null

describe.skipIf(!hasGit)('at kanban board backup stays out of git', () => {
  it('ignores docs/kanban.md.bak from the tracked .gitignore', () => {
    const match = gitOutput(['check-ignore', '-v', '--no-index', KANBAN_BACKUP])
    expect(match).toMatch(/^\.gitignore:\d+:\/docs\/kanban\.md\.bak\t/)
  })
})
