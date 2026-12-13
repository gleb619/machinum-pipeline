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
 * - `ts` — hand-written TypeScript sources and tests under `packages/`, `scripts/`
 *   and `samples/`. Generated files (`*.d.ts`, `packages/*\/src/generated/**`,
 *   `samples/**\/runs|out/**`) are excluded: they are not hand-edited.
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
 * Concurrency: other agents write this tree while the gate runs. A file that
 * vanishes mid-walk is skipped; a file that changes between the stat before and
 * after its read is `unstable` and skipped (it was never measured). When the first
 * scan finds an error-level file, a second scan runs after a short delay: a file
 * that is clean on the second scan was transient oversize from a concurrent writer
 * and does not fail the gate. `MT_SIZE_RESCAN_DELAY_MS` tunes that delay.
 *
 * Usage: tsx scripts/lint-file-size.ts [--kind md|ts] [--json] [--verbose]
 */
import { type Stats, readFileSync, readdirSync, statSync, writeSync } from 'node:fs'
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

/** `statSync`, or `null` when the path vanished between listing and stat. */
function statOrNull(path: string): Stats | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** Recursively list repo-relative POSIX paths of all files under `root`. */
export function listFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry === 'node_modules' || entry === '.git' || entry === 'dist') continue
      const abs = join(dir, entry)
      const stats = statOrNull(abs)
      if (stats === null) continue
      if (stats.isDirectory()) walk(abs)
      else out.push(relative(root, abs).split(sep).join('/'))
    }
  }
  walk(root)
  return out
}

/** Physical line count of text. */
export function countLinesInText(text: string): number {
  if (text.length === 0) return 0
  let lines = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') lines++
  }
  return text.endsWith('\n') ? lines : lines + 1
}

/** Physical line count of a text file. */
export function countLines(path: string): number {
  return countLinesInText(readFileSync(path, 'utf8'))
}

/** A file's line count plus whether it stayed the same size and mtime across the read. */
interface Measurement {
  lines: number
  stable: boolean
}

/** Measure a file, or `null` when it vanished. `stable` is false when it changed under the read. */
function measureFile(path: string): Measurement | null {
  const before = statOrNull(path)
  if (before === null) return null
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return null
  }
  const after = statOrNull(path)
  if (after === null) return null
  const stable = before.size === after.size && before.mtimeMs === after.mtimeMs
  return { lines: countLinesInText(text), stable }
}

/** Files matching `config` globs minus ignores, sorted, repo-relative. */
export function matchFiles(config: KindConfig, files: string[]): string[] {
  const includes = config.globs.map(globToRegExp)
  const excludes = config.ignores.map(globToRegExp)
  return files
    .filter((f) => includes.some((re) => re.test(f)) && !excludes.some((re) => re.test(f)))
    .sort()
}

/** One scan of the tree: the size verdict plus the files skipped because they moved under it. */
export interface ScanResult {
  violations: Violation[]
  unstable: string[]
}

/** A scan result after the confirmation scan that proves an error-level red is transient. */
export interface RescanOutcome extends ScanResult {
  transient: Violation[]
  rescanned: boolean
}

/** Scan `root`: count every matched file, bucketing into violations and skipping unstable ones. */
export function scanKind(config: KindConfig, root: string): ScanResult {
  const violations: Violation[] = []
  const unstable: string[] = []
  for (const file of matchFiles(config, listFiles(root))) {
    const measured = measureFile(join(root, file))
    if (measured === null) continue
    if (!measured.stable) {
      unstable.push(file)
      continue
    }
    if (measured.lines > config.error) {
      violations.push({ path: file, lines: measured.lines, level: 'error', limit: config.error })
    } else if (measured.lines > config.warn) {
      violations.push({ path: file, lines: measured.lines, level: 'warn', limit: config.warn })
    }
  }
  return { violations, unstable }
}

/** Block the process for `ms` milliseconds. */
function sleepSync(ms: number): void {
  if (ms <= 0) return
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Delay before the confirmation scan that proves an error-level red is transient. */
const RESCAN_DELAY_MS = Number(process.env.MT_SIZE_RESCAN_DELAY_MS ?? 200)

/**
 * Emit `scan N done` to stderr after scan N when `MT_SIZE_TRACE_SCAN=1`, so a caller
 * can observe that a scan finished. A synchronous write is required: the following
 * `sleepSync` blocks the event loop, which would delay a buffered pipe write.
 */
function traceScanDone(n: number): void {
  if (process.env.MT_SIZE_TRACE_SCAN === '1') writeSync(2, `scan ${n} done\n`)
}

/**
 * Scan, and when an error-level violation exists scan once more: a file that a
 * concurrent writer shrank between the scans is `transient` and does not fail the
 * gate. The verdict is the second scan, so a still-oversize file keeps the red.
 */
export function scanWithRescan(
  config: KindConfig,
  root: string,
  scan: (config: KindConfig, root: string) => ScanResult = scanKind,
  wait: (ms: number) => void = sleepSync,
  delayMs: number = RESCAN_DELAY_MS,
): RescanOutcome {
  const first = scan(config, root)
  traceScanDone(1)
  const firstErrors = first.violations.filter((v) => v.level === 'error')
  if (firstErrors.length === 0) return { ...first, transient: [], rescanned: false }

  wait(delayMs)
  const second = scan(config, root)
  traceScanDone(2)
  const secondErrorPaths = new Set(
    second.violations.filter((v) => v.level === 'error').map((v) => v.path),
  )
  const transient = firstErrors.filter((v) => !secondErrorPaths.has(v.path))
  return { ...second, transient, rescanned: true }
}

function parseArgs(args: string[]): { kind: string; json: boolean; verbose: boolean } {
  let kind = 'md'
  let json = false
  let verbose = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--kind') {
      kind = args[++i] ?? ''
    } else if (arg === '--json') {
      json = true
    } else if (arg === '--verbose') {
      verbose = true
    } else if (arg === '-h' || arg === '--help') {
      console.log('Usage: tsx scripts/lint-file-size.ts [--kind md|ts] [--json] [--verbose]')
      process.exit(0)
    } else {
      console.error(`Error: unknown option: ${arg}`)
      process.exit(1)
    }
  }
  return { kind, json, verbose }
}

function main(): void {
  const { kind, json, verbose } = parseArgs(process.argv.slice(2))

  const config = KINDS.find((k) => k.kind === kind)
  if (!config) {
    console.error(`Error: unknown --kind '${kind}' (known: ${KINDS.map((k) => k.kind).join(', ')})`)
    process.exit(1)
  }

  const outcome = scanWithRescan(config, process.cwd())
  const { violations, transient, unstable } = outcome
  const errors = violations.filter((v) => v.level === 'error')
  const warns = violations.filter((v) => v.level === 'warn')

  if (json) {
    console.log(
      JSON.stringify(
        { kind, warn: config.warn, error: config.error, violations, transient, unstable },
        null,
        2,
      ),
    )
  } else {
    for (const v of violations) {
      console.log(`${v.path}: ${v.lines} lines (${v.level}, limit ${v.limit})`)
    }
    for (const v of transient) {
      console.log(
        `transient oversize: ${v.path} (${v.lines} lines) — a concurrent writer changed it, the second scan is clean`,
      )
    }
    if (verbose || warns.length > 0 || errors.length > 0 || transient.length > 0) {
      console.log(
        `lint:size (${kind}): ${errors.length} error(s), ` +
          `${warns.length} warning(s), limits warn>${config.warn} error>${config.error}`,
      )
    }
  }

  if (errors.length > 0) process.exit(1)
}

const invokedAsScript = process.argv[1]?.endsWith('lint-file-size.ts') ?? false
if (invokedAsScript) main()
