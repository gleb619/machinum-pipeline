#!/usr/bin/env tsx
/**
 * File-size gate (`pnpm lint:size`).
 *
 * Hand-written source stays navigable: > `warn` lines prints a warning (exit 0),
 * > `error` lines fails the gate (exit 1).
 *
 * Kinds:
 * - `md` — documentation, scoped like the markdownlint docs gate
 *   (`.markdownlint-cli2.jsonc`) plus documented exclusions.
 * - `ts` — tracked TypeScript sources and tests under `packages/`, `scripts/`
 *   and `samples/`. Generated files (`*.d.ts`, `packages/*\/src/generated/**`,
 *   `samples/**\/runs|out/**`) are excluded: they are not hand-edited.
 *
 * Baseline ratchet: `.file-size-baseline.json` lists files that are already over
 * the error limit. They still print as `error (grandfathered)` but do not fail
 * the gate, so the set can be burned down without blocking unrelated work.
 * Entries that drop under the limit are reported as stale.
 *
 * Markdown exclusions and why:
 * - `**` `*.ignore.md`, `docs/plans/**`, `docs/superpowers/**`, `docs/features/**`
 *   — same ignores as the markdownlint gate (scratch/generated areas).
 * - `docs/ideas/**` — scratch idea dumps; convention is to rename raw notes to
 *   `*.ignore.md`, the directory itself is not curated.
 * - `docs/SKILL.md` — single-file install payload consumed by `mt skill` /
 *   `packages/cli/scripts/gen-skill.mjs`; splitting breaks the skill contract.
 * - `docs/kanban.md` — machine-mutated board that grows with task count.
 *
 * Usage: tsx scripts/lint-file-size.ts [--kind md|ts] [--json] [--verbose]
 *        [--baseline <path>]
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

export interface SizeLimit {
  warn: number
  error: number
}

export interface KindConfig extends SizeLimit {
  kind: string
  /** Glob include patterns, matched against repo-relative POSIX paths. */
  globs: string[]
  /** Glob exclude patterns. */
  ignores: string[]
}

export const KINDS: KindConfig[] = [
  {
    kind: 'md',
    warn: 150,
    error: 300,
    globs: ['docs/**/*.md', 'README.md', 'AGENTS.md', 'CLAUDE.md', 'samples/*/README.md'],
    ignores: [
      '**/*.ignore.md',
      'docs/plans/**',
      'docs/superpowers/**',
      'docs/features/**',
      'docs/ideas/**',
      'docs/SKILL.md',
      'docs/kanban.md',
    ],
  },
  {
    kind: 'ts',
    warn: 300,
    error: 600,
    globs: [
      'packages/**/*.ts',
      'packages/**/*.tsx',
      'scripts/**/*.ts',
      'samples/**/*.ts',
      'samples/**/*.tsx',
    ],
    ignores: [
      '**/*.d.ts',
      '**/generated/**',
      '**/node_modules/**',
      '**/dist/**',
      'samples/**/runs/**',
      'samples/**/out/**',
    ],
  },
]

export interface Violation {
  path: string
  lines: number
  level: 'warn' | 'error'
  limit: number
}

export interface Baseline {
  [kind: string]: string[]
}

/** Convert a glob (`**`, `*`, `?`) to an anchored RegExp for POSIX paths. */
export function globToRegExp(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        // `**/` matches zero or more path segments; bare `**` matches anything
        if (glob[i + 2] === '/') {
          re += '(?:[^/]+/)*'
          i += 2
        } else {
          re += '.*'
          i += 1
        }
      } else {
        re += '[^/]*'
      }
    } else if (ch === '?') {
      re += '[^/]'
    } else if (ch !== undefined && '.+^${}()|[]\\'.includes(ch)) {
      re += `\\${ch}`
    } else {
      re += ch
    }
  }
  return new RegExp(`^${re}$`)
}

/** Recursively list repo-relative POSIX paths of all files under `root`. */
export function listFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === '.git' || entry === 'dist') continue
      const abs = join(dir, entry)
      if (statSync(abs).isDirectory()) walk(abs)
      else out.push(relative(root, abs).split(sep).join('/'))
    }
  }
  walk(root)
  return out
}

/** Physical line count of a text file. */
export function countLines(path: string): number {
  const text = readFileSync(path, 'utf8')
  if (text.length === 0) return 0
  let lines = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') lines++
  }
  return text.endsWith('\n') ? lines : lines + 1
}

/** Files matching `config` globs minus ignores, sorted, repo-relative. */
export function matchFiles(config: KindConfig, files: string[]): string[] {
  const includes = config.globs.map(globToRegExp)
  const excludes = config.ignores.map(globToRegExp)
  return files
    .filter((f) => includes.some((re) => re.test(f)) && !excludes.some((re) => re.test(f)))
    .sort()
}

/** Count lines for every matched file and bucket into violations. */
export function collectViolations(config: KindConfig, root: string): Violation[] {
  const violations: Violation[] = []
  for (const file of matchFiles(config, listFiles(root))) {
    const lines = countLines(join(root, file))
    if (lines > config.error) {
      violations.push({ path: file, lines, level: 'error', limit: config.error })
    } else if (lines > config.warn) {
      violations.push({ path: file, lines, level: 'warn', limit: config.warn })
    }
  }
  return violations
}

/** Read the baseline ratchet file. Missing file = empty baseline. */
export function loadBaseline(path: string): Baseline {
  if (!existsSync(path)) return {}
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`baseline must be an object of kind -> path[]: ${path}`)
  }
  const baseline: Baseline = {}
  for (const [kind, paths] of Object.entries(parsed)) {
    if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string')) {
      throw new Error(`baseline '${kind}' must be an array of strings: ${path}`)
    }
    baseline[kind] = paths as string[]
  }
  return baseline
}

export interface PartitionedViolations {
  /** Error-level violations not covered by the baseline: these fail the gate. */
  errors: Violation[]
  /** Error-level violations listed in the baseline: reported, not blocking. */
  grandfathered: Violation[]
  warns: Violation[]
  /** Baseline entries that no longer exceed the error limit. */
  stale: string[]
}

/** Split violations into blocking errors, grandfathered errors and warnings. */
export function partitionViolations(
  violations: Violation[],
  baselinePaths: readonly string[],
): PartitionedViolations {
  const known = new Set(baselinePaths)
  const errors: Violation[] = []
  const grandfathered: Violation[] = []
  const warns: Violation[] = []
  for (const v of violations) {
    if (v.level === 'warn') warns.push(v)
    else if (known.has(v.path)) grandfathered.push(v)
    else errors.push(v)
  }
  const overLimit = new Set(violations.filter((v) => v.level === 'error').map((v) => v.path))
  const stale = baselinePaths.filter((p) => !overLimit.has(p)).sort()
  return { errors, grandfathered, warns, stale }
}

function parseArgs(args: string[]): { kind: string; json: boolean; verbose: boolean; baseline: string } {
  let kind = 'md'
  let json = false
  let verbose = false
  let baseline = '.file-size-baseline.json'
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--kind') {
      kind = args[++i] ?? ''
    } else if (arg === '--json') {
      json = true
    } else if (arg === '--verbose') {
      verbose = true
    } else if (arg === '--baseline') {
      baseline = args[++i] ?? ''
    } else if (arg === '-h' || arg === '--help') {
      console.log(
        'Usage: tsx scripts/lint-file-size.ts [--kind md|ts] [--json] [--verbose] [--baseline <path>]',
      )
      process.exit(0)
    } else {
      console.error(`Error: unknown option: ${arg}`)
      process.exit(1)
    }
  }
  return { kind, json, verbose, baseline }
}

function main(): void {
  const { kind, json, verbose, baseline: baselinePath } = parseArgs(process.argv.slice(2))

  const config = KINDS.find((k) => k.kind === kind)
  if (!config) {
    console.error(`Error: unknown --kind '${kind}' (known: ${KINDS.map((k) => k.kind).join(', ')})`)
    process.exit(1)
  }

  const root = process.cwd()
  const violations = collectViolations(config, root)
  const baseline = loadBaseline(join(root, baselinePath))[kind] ?? []
  const { errors, grandfathered, warns, stale } = partitionViolations(violations, baseline)

  if (json) {
    console.log(
      JSON.stringify(
        {
          kind,
          warn: config.warn,
          error: config.error,
          violations,
          grandfathered: grandfathered.map((v) => v.path),
          stale,
        },
        null,
        2,
      ),
    )
  } else {
    for (const v of violations) {
      const note = grandfathered.includes(v) ? ' (grandfathered)' : ''
      console.log(`${v.path}: ${v.lines} lines (${v.level}${note}, limit ${v.limit})`)
    }
    for (const path of stale) {
      console.log(`${path}: baseline entry is stale (now under the error limit)`)
    }
    if (verbose || warns.length > 0 || errors.length > 0 || grandfathered.length > 0 || stale.length > 0) {
      console.log(
        `lint:size (${kind}): ${errors.length} error(s), ${grandfathered.length} grandfathered, ` +
          `${warns.length} warning(s), limits warn>${config.warn} error>${config.error}`,
      )
    }
  }

  if (errors.length > 0) process.exit(1)
}

const invokedAsScript = process.argv[1]?.endsWith('lint-file-size.ts') ?? false
if (invokedAsScript) main()
