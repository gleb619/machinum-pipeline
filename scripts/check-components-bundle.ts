#!/usr/bin/env tsx
/**
 * Component bundle freshness gate.
 *
 * `mt serve` serves the prebuilt `packages/components/dist` bundle. A source change that is not
 * rebuilt leaves every new panel invisible while the source tests still pass, so this gate
 * compares the newest non-test source file with `packages/components/dist/index.html`.
 *
 * `pnpm lint` warns (exit 0); `pnpm lint:bundle:strict` (used by `pnpm ci:local`) fails on a
 * stale bundle. A missing bundle is only reported: a fresh checkout has not built it, and there
 * is no older bundle to hide a panel.
 *
 * Usage: tsx scripts/check-components-bundle.ts [--strict] [--json]
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const COMPONENTS_SRC = 'packages/components/src'
export const COMPONENTS_BUNDLE = 'packages/components/dist/index.html'

const IGNORED_DIRS = new Set(['node_modules', 'dist', 'generated', '.git'])

export type BundleReason = 'fresh' | 'stale' | 'no-bundle' | 'no-source'

export interface BundleState {
  bundlePath: string
  bundleMtimeMs: number | null
  newestSourcePath: string | null
  newestSourceMtimeMs: number | null
  /** Milliseconds between the source change and the bundle build, when both exist. */
  sourceLeadMs: number | null
  /** Milliseconds since the bundle was built, when it exists. */
  buildAgeMs: number | null
  reason: BundleReason
  stale: boolean
}

export interface NewestSource {
  path: string
  mtimeMs: number
}

function toPosix(path: string): string {
  return path.split(sep).join('/')
}

/** Bundled sources only: test, spec and declaration files never reach the bundle. */
function isSourceFile(path: string): boolean {
  if (!/\.(vue|ts|tsx|js|mjs)$/.test(path)) return false
  return !/\.(test|spec)\.[^.]+$/.test(path) && !/\.d\.ts$/.test(path)
}

function walkNewest(dir: string, newest: NewestSource | null): NewestSource | null {
  let selected = newest
  for (const entry of readdirSync(dir).sort()) {
    const absolute = join(dir, entry)
    const stats = statSync(absolute)
    if (stats.isDirectory()) {
      if (IGNORED_DIRS.has(entry)) continue
      selected = walkNewest(absolute, selected)
      continue
    }
    if (!isSourceFile(entry)) continue
    if (selected === null || stats.mtimeMs > selected.mtimeMs) {
      selected = { path: absolute, mtimeMs: stats.mtimeMs }
    }
  }
  return selected
}

/** Newest bundle source under `dir`, or `null` when the directory holds none. */
export function newestSource(dir: string): NewestSource | null {
  return existsSync(dir) ? walkNewest(dir, null) : null
}

/** Compare the newest source file with the built bundle at `rootDir`. */
export function inspectBundle(rootDir: string, now = Date.now()): BundleState {
  const bundlePath = join(rootDir, COMPONENTS_BUNDLE)
  const source = newestSource(join(rootDir, COMPONENTS_SRC))
  const bundleExists = existsSync(bundlePath)
  const bundleMtimeMs = bundleExists ? statSync(bundlePath).mtimeMs : null

  const base: BundleState = {
    bundlePath,
    bundleMtimeMs,
    newestSourcePath: source ? toPosix(relative(rootDir, source.path)) : null,
    newestSourceMtimeMs: source?.mtimeMs ?? null,
    sourceLeadMs: null,
    buildAgeMs: bundleMtimeMs === null ? null : now - bundleMtimeMs,
    reason: 'fresh',
    stale: false,
  }

  if (bundleMtimeMs === null) {
    return { ...base, reason: 'no-bundle' }
  }
  if (source === null) {
    return { ...base, reason: 'no-source' }
  }

  const sourceLeadMs = source.mtimeMs - bundleMtimeMs
  const stale = sourceLeadMs > 0
  return { ...base, sourceLeadMs, reason: stale ? 'stale' : 'fresh', stale }
}

/** Human age such as `2h 3m`; `0s` for a just-built bundle. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** Lines printed by the gate, one per fact plus the result. */
export function renderReport(state: BundleState): string[] {
  const lines: string[] = []
  if (state.bundleMtimeMs === null) {
    lines.push(
      `components-bundle: no bundle at ${toPosix(state.bundlePath)} (build with \`pnpm --filter=@mt/components build\`)`,
    )
    lines.push('components-bundle: RESULT=NO-BUNDLE (nothing to check)')
    return lines
  }

  lines.push(
    `components-bundle: bundle ${toPosix(state.bundlePath)} ` +
      `built ${formatDuration(state.buildAgeMs ?? 0)} ago`,
  )
  if (state.newestSourcePath === null || state.newestSourceMtimeMs === null) {
    lines.push('components-bundle: RESULT=NO-SOURCE (nothing to compare)')
    return lines
  }

  if (state.stale) {
    lines.push(
      `components-bundle: newest source ${state.newestSourcePath} is ` +
        `${formatDuration(state.sourceLeadMs ?? 0)} newer than the bundle`,
    )
    lines.push('components-bundle: RESULT=STALE (run `pnpm --filter=@mt/components build`)')
  } else {
    lines.push(`components-bundle: newest source ${state.newestSourcePath}`)
    lines.push('components-bundle: RESULT=FRESH')
  }
  return lines
}

function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

/** Exit code for the gate; `rootDir` is injectable so tests need no real bundle. */
export function main(argv: string[], rootDir = repoRoot()): number {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: tsx scripts/check-components-bundle.ts [--strict] [--json]')
    return 0
  }
  const unknown = argv.find((arg) => arg !== '--strict' && arg !== '--json')
  if (unknown !== undefined) {
    console.error(`components-bundle: unknown arg: ${unknown}`)
    return 2
  }

  const state = inspectBundle(rootDir)

  if (argv.includes('--json')) {
    console.log(JSON.stringify(state, null, 2))
  } else {
    for (const line of renderReport(state)) console.log(line)
  }

  const strict = argv.includes('--strict')
  if (state.stale && strict) {
    console.error('components-bundle: !!! STALE bundle fails this strict gate (pnpm ci:local) !!!')
    return 1
  }
  if (state.stale) {
    console.warn('components-bundle: !!! stale bundle: rebuild before merging !!!')
  }
  return 0
}

const invokedAsScript = process.argv[1]?.endsWith('check-components-bundle.ts') ?? false
if (invokedAsScript) process.exit(main(process.argv.slice(2)))
