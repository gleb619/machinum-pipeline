import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')

/** Plan doc path referenced from a kanban board row. */
const PLAN_FILE = /docs\/plans\/[A-Za-z0-9._-]+\.md/g

/**
 * Plan docs the board points at, or `null` when the checkout has no `docs/kanban.md` (published
 * tarball, Docker build context) so the assertion is skipped instead of failing.
 */
function referencedPlanFiles(): string[] | null {
  const kanbanPath = join(rootDir, 'docs/kanban.md')
  if (!existsSync(kanbanPath)) return null
  return [...new Set(readFileSync(kanbanPath, 'utf8').match(PLAN_FILE) ?? [])].sort()
}

/** Paths tracked under `docs/plans/`, or `null` when the checkout has no git metadata. */
function trackedPlanFiles(): Set<string> | null {
  try {
    const output = execFileSync('git', ['ls-files', 'docs/plans'], {
      cwd: rootDir,
      encoding: 'utf8',
    })
    return new Set(output.split('\n').filter(Boolean))
  } catch {
    return null
  }
}

const referenced = referencedPlanFiles()
const tracked = trackedPlanFiles()

describe('kanban plan docs', () => {
  it.skipIf(referenced === null || tracked === null)(
    'tracks every board-referenced plan so clones receive it',
    () => {
      const planFiles = referenced ?? []
      const trackedPaths = tracked ?? new Set<string>()
      expect(planFiles.length).toBeGreaterThan(0)
      expect(planFiles.filter((file) => !trackedPaths.has(file))).toEqual([])
    },
  )
})
