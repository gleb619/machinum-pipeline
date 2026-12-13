#!/usr/bin/env tsx
/**
 * Commit-scope guard (`pnpm commit:scope`).
 *
 * A sibling agent once ran `git add -A` and swept this session's uncommitted GraphPane work into a
 * docs commit (`e1c9ec6`, T410). The repo cannot stop a stray `git add`, but it can make the sweep
 * visible before the commit lands: this CLI reads the staged set from the git index, groups it by
 * scope, and fails when a file belongs to a scope the committer did not declare.
 *
 * Usage:
 *   tsx scripts/commit-scope.ts [--expect <scope>]…
 *     --expect <scope>  declare a scope the commit may carry (repeatable); a scope also covers
 *                       its children (`--expect packages/components` covers its `src/…`).
 *                       With no `--expect`, print the breakdown and exit 0.
 */
import { execFileSync } from 'node:child_process'

/** First segment that owns a path: `packages/<name>`, `samples/<name>`, else the first segment. */
export function scopeOf(path: string): string {
  const segments = path
    .replace(/^\.\//, '')
    .split('\\')
    .join('/')
    .split('/')
    .filter((segment) => segment.length > 0)
  if (segments.length <= 1) return 'root'
  const [first, second] = segments
  if ((first === 'packages' || first === 'samples') && second !== undefined) {
    return `${first}/${second}`
  }
  return first ?? 'root'
}

/** A declared scope covers itself and every child path under it. */
function coveredBy(scope: string, expected: string): boolean {
  return scope === expected || scope.startsWith(`${expected}/`)
}

/**
 * Staged paths whose scope no declared scope covers. An empty declaration enforces nothing, so the
 * guard only checks what the committer opted into.
 */
export function stagedScopeViolations(
  files: readonly string[],
  expectedScopes: readonly string[],
): string[] {
  const expected = expectedScopes.map((scope) => scope.replace(/\/+$/, '')).filter(Boolean)
  if (expected.length === 0) return []
  return files.filter((file) => {
    const scope = scopeOf(file)
    return !expected.some((entry) => coveredBy(scope, entry))
  })
}

interface Options {
  expects: string[]
}

function parseArgs(args: string[]): Options {
  const expects: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? ''
    if (arg === '--expect') {
      const value = args[++index]
      if (value === undefined) fail('--expect needs a scope')
      expects.push(value)
    } else if (arg.startsWith('--expect=')) {
      expects.push(arg.slice('--expect='.length))
    } else if (arg === '-h' || arg === '--help') {
      console.log(
        'Usage: tsx scripts/commit-scope.ts [--expect <scope>]…\n' +
          '  --expect <scope>  declare a scope the commit may carry (repeatable)',
      )
      process.exit(0)
    } else {
      fail(`unknown argument: ${arg}`)
    }
  }
  return { expects }
}

function fail(message: string): never {
  console.error(`commit:scope: ${message}`)
  process.exit(2)
}

function stagedFiles(): string[] {
  const names = execFileSync('git', ['diff', '--cached', '--name-only'], { encoding: 'utf8' })
  return names
    .split('\n')
    .map((name) => name.trim())
    .filter((name) => name !== '')
}

function groupByScope(files: readonly string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const file of files) {
    const scope = scopeOf(file)
    const bucket = groups.get(scope)
    if (bucket) bucket.push(file)
    else groups.set(scope, [file])
  }
  return new Map([...groups].sort(([a], [b]) => a.localeCompare(b)))
}

function printBreakdown(groups: Map<string, string[]>): void {
  const total = [...groups.values()].reduce((sum, files) => sum + files.length, 0)
  console.log(`commit:scope: ${total} staged file(s) in ${groups.size} scope(s)`)
  for (const [scope, files] of groups) {
    console.log(`  ${scope} (${files.length})`)
    for (const file of [...files].sort((a, b) => a.localeCompare(b))) {
      console.log(`    ${file}`)
    }
  }
}

function main(): void {
  const options = parseArgs(process.argv.slice(2))
  const files = stagedFiles()
  if (files.length === 0) {
    console.log('commit:scope: no staged files')
    return
  }
  printBreakdown(groupByScope(files))
  if (options.expects.length === 0) return

  const violations = stagedScopeViolations(files, options.expects)
  const declared = options.expects.join(', ')
  if (violations.length === 0) {
    console.log(`commit:scope: OK — every staged file is inside ${declared}`)
    return
  }
  console.error(`commit:scope: FAIL — staged file(s) outside ${declared}:`)
  for (const file of violations) console.error(`  ${file} (${scopeOf(file)})`)
  console.error('commit:scope: unstage these paths and stage by scope (docs/change-workflow.md)')
  process.exit(1)
}

const invokedAsScript = process.argv[1]?.endsWith('commit-scope.ts') ?? false
if (invokedAsScript) main()
