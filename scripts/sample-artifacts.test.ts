import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')

/** Sample trees whose generated chapter output must never be committed. */
const SAMPLES = ['samples/sample1-tutorial', 'samples/sample2-practical'] as const

/** Generated paths that leaked into a merge in commit 4255bdb2. Each must stay ignored. */
const LEAKED = [
  'samples/sample1-tutorial/chapters/summary/chapter1.md',
  'samples/sample1-tutorial/chapters/summary/chapter2.md',
  'samples/sample2-practical/chapters/schema/chunks/chapter1.jsonl',
  'samples/sample2-practical/chapters/schema/chunks/chapter2.jsonl',
] as const

/** Checked-in fixtures that legitimately live under a sample `chapters/` tree. */
const TRACKED_FIXTURES = new Set([
  'samples/sample1-tutorial/chapters/.gitkeep',
  'samples/sample1-tutorial/chapters/ladder-chapters/.gitkeep',
  'samples/sample2-practical/chapters/.gitkeep',
  'samples/sample2-practical/chapters/names.json',
])

/** Git output, or `null` when git cannot answer (published tarball, Docker build context). */
function gitOutput(args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: rootDir, encoding: 'utf-8', stdio: 'pipe' })
  } catch {
    return null
  }
}

const hasGit = gitOutput(['rev-parse', '--is-inside-work-tree']) !== null

function lines(output: string): string[] {
  return output.split('\n').filter((line) => line !== '')
}

function isTrackedFixture(path: string): boolean {
  return TRACKED_FIXTURES.has(path)
}

describe.skipIf(!hasGit)('sample run artifacts stay out of git', () => {
  it('tracks no generated chapter artifact', () => {
    const trackedGenerated = SAMPLES.flatMap((sample) =>
      lines(gitOutput(['ls-files', sample]) ?? '').filter(
        (path) => path.startsWith(`${sample}/chapters/`) && !isTrackedFixture(path),
      ),
    )
    expect(trackedGenerated).toEqual([])
  })

  it('ignores the paths that leaked in commit 4255bdb2', () => {
    const notIgnored = LEAKED.filter((path) => gitOutput(['check-ignore', '-q', path]) === null)
    expect(notIgnored).toEqual([])
  })

  it('leaves no untracked file under a sample tree', () => {
    const untracked = lines(
      gitOutput(['status', '--porcelain', '--untracked-files=all', '--', ...SAMPLES]) ?? '',
    ).filter((line) => line.startsWith('?? '))
    expect(untracked).toEqual([])
  })
})
