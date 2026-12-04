#!/usr/bin/env tsx
/**
 * Stale build-info cleaner (runs inside `pnpm typecheck`).
 *
 * `tsconfig.base.json` sets `composite: true`, so every typecheck writes a `*.tsbuildinfo`
 * that records every file the last run saw. A file deleted by a merge or a parallel agent
 * leaves a stale record, and the next tsc/vue-tsc fails with TS6053 even though the tree is
 * clean. This script deletes a build info when any recorded path no longer exists, and also
 * when the file cannot be parsed or its format is unknown: a cold typecheck is always safe.
 *
 * Usage: tsx scripts/clean-tsbuildinfo.ts [root]
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

const SCANNED_DIRS = ['packages', 'samples']
const SKIPPED_DIRS = new Set(['node_modules', '.git'])

function toPosix(path: string): string {
  return path.split(sep).join('/')
}

function findBuildInfos(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(entry)) continue
    const abs = join(dir, entry)
    if (statSync(abs).isDirectory()) findBuildInfos(abs, out)
    else if (entry.endsWith('.tsbuildinfo')) out.push(abs)
  }
}

function namesFromFileInfos(fileInfos: unknown[]): string[] | null {
  const names: string[] = []
  for (const entry of fileInfos) {
    const name =
      typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'name') : undefined
    if (typeof name !== 'string') return null
    names.push(name)
  }
  return names
}

/**
 * Absolute paths recorded in a parsed build info. Handles the v1 top-level `fileNames`, the
 * v2 `fileInfos[].name`, and the legacy `program.fileNames` shape. `null` means unknown.
 */
export function recordedFiles(infoPath: string, parsed: unknown): string[] | null {
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const program =
    typeof record.program === 'object' && record.program !== null
      ? (record.program as Record<string, unknown>)
      : undefined
  const raw = Array.isArray(record.fileNames)
    ? record.fileNames
    : Array.isArray(record.fileInfos)
      ? namesFromFileInfos(record.fileInfos)
      : Array.isArray(program?.fileNames)
        ? program.fileNames
        : null
  if (raw === null || raw.length === 0) return null
  if (!raw.every((name): name is string => typeof name === 'string')) return null
  const base = dirname(infoPath)
  return raw.map((name) => resolve(base, name))
}

function recordedPaths(infoPath: string): string[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(infoPath, 'utf8'))
  } catch {
    return null
  }
  return recordedFiles(infoPath, parsed)
}

/** Delete every build info under `root` that is stale or unreadable; return removed paths. */
export function cleanStaleBuildInfo(root: string): string[] {
  const infos: string[] = []
  for (const dir of SCANNED_DIRS) {
    const abs = join(root, dir)
    if (existsSync(abs)) findBuildInfos(abs, infos)
  }
  const removed: string[] = []
  for (const infoPath of infos.sort()) {
    const files = recordedPaths(infoPath)
    if (files?.every((file) => existsSync(file))) continue
    rmSync(infoPath, { force: true })
    removed.push(infoPath)
  }
  return removed
}

function main(): void {
  const root = resolve(process.argv[2] ?? process.cwd())
  for (const infoPath of cleanStaleBuildInfo(root)) {
    console.log(`clean-tsbuildinfo: removed ${toPosix(relative(root, infoPath))}`)
  }
}

const invokedAsScript = process.argv[1]?.endsWith('clean-tsbuildinfo.ts') ?? false
if (invokedAsScript) main()
