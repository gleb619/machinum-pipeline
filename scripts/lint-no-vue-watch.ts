#!/usr/bin/env tsx
/**
 * No-`watch` gate (`pnpm lint:vue-watch`). Strict: every watch-family call must carry a valid
 * pragma, with no baseline ratchet.
 *
 * `packages/components` is the only Vue frontend and follows an emit-first policy: derive state
 * with `computed`, talk to the parent via props/emits, and use lifecycle hooks instead of
 * `watch`/`watchEffect`. This CLI scans `.vue` `<script>` blocks and `.ts` with the TypeScript AST.
 *
 * Escape hatch: `// vue-watch-allow: <reason>` on the same or the previous line, reason of at
 * least 8 non-space characters. Only third-party imperative bridges and app-level side effects
 * that a watcher safely expresses use it. An empty/short reason is an error; an unused pragma warns.
 *
 * Usage:
 *   tsx scripts/lint-no-vue-watch.ts [paths…] [--json] [--staged] [--warn]
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import {
  MIN_REASON,
  type PragmaUse,
  type WatchCounts,
  type WatchSite,
  scanFile,
} from './lib/no-vue-watch'

export { extractScriptBlocks, findWatchSites } from './lib/no-vue-watch'
export type { ScriptBlock, WatchCounts, WatchSite } from './lib/no-vue-watch'

const DEFAULT_ROOT = 'packages/components/src'
const IGNORED = ['node_modules', 'dist', 'generated', '.git']

function toPosix(path: string): string {
  return path.split(sep).join('/')
}

function isCandidate(path: string): boolean {
  const posix = toPosix(path)
  if (!/\.(vue|ts)$/.test(posix)) return false
  if (/\.(test|spec)\.ts$/.test(posix) || /\.d\.ts$/.test(posix)) return false
  return !posix.split('/').some((part) => IGNORED.includes(part))
}

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir).sort()) {
    const abs = join(dir, entry)
    if (statSync(abs).isDirectory()) walk(abs, out)
    else if (isCandidate(abs)) out.push(abs)
  }
}

function collectFiles(root: string, inputs: string[]): string[] {
  const out: string[] = []
  for (const target of inputs.length > 0 ? inputs : [DEFAULT_ROOT]) {
    const abs = join(root, target)
    if (statSync(abs).isDirectory()) walk(abs, out)
    else if (isCandidate(abs)) out.push(abs)
  }
  return [...new Set(out.map((path) => toPosix(relative(root, path))))].sort()
}

function stagedFiles(root: string, inputs: string[]): string[] {
  const spec = inputs.length > 0 ? inputs : [DEFAULT_ROOT]
  const names = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=ACM', '--', ...spec],
    { cwd: root, encoding: 'utf8' },
  )
  return names
    .split('\n')
    .map((name) => name.trim())
    .filter((name) => name !== '' && isCandidate(name))
    .sort()
}

function readSource(root: string, file: string, staged: boolean): string {
  if (staged) return execFileSync('git', ['show', `:${file}`], { cwd: root, encoding: 'utf8' })
  return readFileSync(join(root, file), 'utf8')
}

interface Options {
  paths: string[]
  json: boolean
  staged: boolean
  warn: boolean
}

function parseArgs(args: string[]): Options {
  const options: Options = { paths: [], json: false, staged: false, warn: false }
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? ''
    if (arg === '--json') options.json = true
    else if (arg === '--staged') options.staged = true
    else if (arg === '--warn') options.warn = true
    else if (arg === '-h' || arg === '--help') {
      console.log('Usage: tsx scripts/lint-no-vue-watch.ts [paths…] [--json] [--staged] [--warn]')
      process.exit(0)
    } else if (arg.startsWith('-')) {
      console.error(`Error: unknown option: ${arg}`)
      process.exit(1)
    } else options.paths.push(arg)
  }
  return options
}

function main(): void {
  const options = parseArgs(process.argv.slice(2))
  const root = process.cwd()
  const files = options.staged
    ? stagedFiles(root, options.paths)
    : collectFiles(root, options.paths)
  const errors: string[] = []
  const warnings: string[] = []
  const current: Record<string, WatchCounts> = {}
  const sites: WatchSite[] = []
  const pragmas: Array<PragmaUse & { file: string }> = []

  for (const file of files) {
    const scan = scanFile(file, readSource(root, file, options.staged))
    current[file] = { calls: scan.sites.length, imports: scan.imports }
    sites.push(...scan.sites)
    for (const pragma of scan.pragmas) {
      pragmas.push({ ...pragma, file })
      if (!pragma.valid) {
        const kind = pragma.used ? 'invalid' : 'unused'
        errors.push(
          `${file}:${pragma.line}: ${kind} pragma — reason must be at least ${MIN_REASON} non-space characters`,
        )
      } else if (!pragma.used) {
        warnings.push(`${file}:${pragma.line}: unused vue-watch-allow pragma`)
      }
    }
    for (const site of scan.sites) {
      if (site.allowed) continue
      errors.push(
        `${file}:${site.line}: ${site.name} is not allowed — add a // vue-watch-allow: <reason> or derive the state without a watcher`,
      )
    }
  }

  const totalCalls = Object.values(current).reduce((sum, counts) => sum + counts.calls, 0)
  const totalImports = Object.values(current).reduce((sum, counts) => sum + counts.imports, 0)
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          files: current,
          sites,
          pragmas,
          errors,
          warnings,
          totals: { files: files.length, calls: totalCalls, imports: totalImports },
        },
        null,
        2,
      ),
    )
  } else {
    for (const message of errors) console.error(`error: ${message}`)
    for (const message of warnings) console.warn(`warn: ${message}`)
    console.log(
      `lint:vue-watch: ${errors.length} error(s), ${warnings.length} warning(s) — ` +
        `${files.length} file(s), ${totalCalls} call(s), ${totalImports} import(s)`,
    )
  }
  if (errors.length > 0 && !options.warn) process.exit(1)
}

const invokedAsScript = process.argv[1]?.endsWith('lint-no-vue-watch.ts') ?? false
if (invokedAsScript) {
  try {
    main()
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
