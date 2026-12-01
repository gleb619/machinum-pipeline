/**
 * Refuse-before-delete cleanup of the generated book tree.
 *
 *   pnpm run cleanup                              # counts + exit 1 when something is worth keeping
 *   pnpm run cleanup -- --force                   # remove the generated artefacts
 *   pnpm run cleanup -- --dry-run                 # print the blast radius, delete nothing
 *   pnpm run cleanup -- --keep-glossary --force   # also preserve the pinned terms
 *   pnpm run cleanup -- --root <dir>              # another project root (tests)
 *
 * The plain `rm -rf` this script replaces deleted a finished book, the human-pinned glossary and
 * the LLM cache in one go, so removal is now guarded: a live run lock under `.mt/run.lock` stops
 * it outright, and `--force` is required once a finished book, translations or `runs/` backups
 * exist. Every directory is reported with its file count, so the blast radius is on screen.
 *
 * `runs/` is never a target (the backups are the only evidence of past runs) and
 * `chapters/names.json` is never a target either (hand-edited editorial data).
 */
import { readFile, readdir, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type RunLockData, isProcessAliveAndMatching } from '@mt/core'

/** The sample directory; kept local so a broken `mt.json` never blocks a cleanup. */
const SAMPLE_ROOT = resolve(import.meta.dirname, '..')

/** Generated directories removed by a full cleanup (counted recursively). */
export const CLEANUP_DIRS = [
  'chapters/normalized',
  'chapters/ru',
  'chapters/schema',
  'chapters/book',
  'chapters/filtered',
  'chapters/prepared',
  '.mt',
] as const

/** Generated single files removed by a full cleanup. */
export const CLEANUP_FILES = [
  'chapters/titles.json',
  'chapters/glossary.json',
  '.mt-translate-prompts.jsonl',
] as const

/** Targets `--keep-glossary` preserves: the terms a human approved. */
export const GLOSSARY_TARGETS: readonly string[] = ['chapters/glossary.json']

/** Kept whatever the flags say: run backups and the hand-edited names table. */
export const NEVER_REMOVED: readonly string[] = ['runs', 'chapters/names.json']

const USAGE = 'usage: cleanup [--force] [--dry-run] [--keep-glossary] [--root <dir>]'

/** Presence here makes `--force` mandatory. */
const PROTECTED: ReadonlyArray<{ rel: string; note: string }> = [
  { rel: 'chapters/book', note: 'an assembled book' },
  { rel: 'chapters/ru', note: 'translated chapters' },
  { rel: 'runs', note: 'run backups' },
]

/** Which guard stopped the removal. */
export type CleanupRefusal = 'locked' | 'needs-force'

export interface CleanupEntry {
  rel: string
  kind: 'dir' | 'file'
  /** Files this entry takes with it (1 for a single file). */
  files: number
  /** `false` for an absent entry, a dry run, a refusal or a `--keep-glossary` preserve. */
  removed: boolean
}

export interface CleanupOptions {
  /** Project root. Default: the sample itself. */
  root?: string
  /** Allow deleting artefacts worth keeping (`--force`). */
  force?: boolean
  /** Report without deleting anything (`--dry-run`). */
  dryRun?: boolean
  /** Preserve `chapters/glossary.json` (`--keep-glossary`). */
  keepGlossary?: boolean
  /** Injected sink (tests). Default: `console.log`. */
  log?: (line: string) => void
}

export interface CleanupResult {
  root: string
  dryRun: boolean
  /** Set when a guard stopped the removal. */
  refused?: CleanupRefusal
  /** The live holder when `refused === 'locked'`. */
  lock?: RunLockData
  /** Why `--force` was required, in display order. */
  needsForce: string[]
  entries: CleanupEntry[]
  removedFiles: number
  exitCode: number
}

/** Regular files below a directory; 0 when it is absent. */
async function countTree(path: string): Promise<number> {
  try {
    const entries = await readdir(path, { withFileTypes: true, recursive: true })
    return entries.filter((entry) => entry.isFile()).length
  } catch {
    return 0
  }
}

/** Kind and file count of one target under `root`; `undefined` when it does not exist. */
async function inspectTarget(root: string, rel: string): Promise<CleanupEntry | undefined> {
  const path = join(root, rel)
  const stats = await stat(path).catch(() => undefined)
  if (!stats) return undefined
  if (stats.isDirectory()) {
    return { rel, kind: 'dir', files: await countTree(path), removed: false }
  }
  return { rel, kind: 'file', files: 1, removed: false }
}

/** File count of a protected path, whether it is a directory tree or a single file. */
async function countPath(root: string, rel: string): Promise<number> {
  const entry = await inspectTarget(root, rel)
  return entry?.files ?? 0
}

/** Display path: a trailing slash marks a directory. */
function label(entry: CleanupEntry): string {
  return entry.kind === 'dir' ? `${entry.rel}/` : entry.rel
}

/**
 * The holder of `.mt/run.lock` while that process is alive. A dead holder (crashed run, recycled
 * pid) leaves a stale lock that must not block a cleanup, so it is ignored.
 */
export async function liveRunLock(root: string): Promise<RunLockData | undefined> {
  let holder: RunLockData
  try {
    holder = JSON.parse(await readFile(join(root, '.mt', 'run.lock'), 'utf-8')) as RunLockData
  } catch {
    return undefined
  }
  if (typeof holder?.pid !== 'number') return undefined
  if (!isProcessAliveAndMatching(holder.pid, holder.processStartTime)) return undefined
  return holder
}

/**
 * Evaluate the guards, then remove the generated artefacts, reporting the file count of every
 * target. Nothing is deleted while a live run holds the project lock, and nothing is deleted
 * without `--force` once an artefact worth keeping exists; both refusals exit 1.
 */
export async function cleanupProject(options: CleanupOptions = {}): Promise<CleanupResult> {
  const root = resolve(options.root ?? SAMPLE_ROOT)
  const dryRun = options.dryRun ?? false
  const force = options.force ?? false
  const keepGlossary = options.keepGlossary ?? false
  const log = options.log ?? ((line: string) => console.log(line))
  const say = (line: string): void => {
    log(`cleanup: ${line}`)
  }

  const holder = await liveRunLock(root)
  const entries: CleanupEntry[] = []
  for (const rel of [...CLEANUP_DIRS, ...CLEANUP_FILES]) {
    const entry = await inspectTarget(root, rel)
    entries.push(entry ?? { rel, kind: 'dir', files: 0, removed: false })
  }

  const needsForce: string[] = []
  for (const guard of PROTECTED) {
    const files = await countPath(root, guard.rel)
    if (files > 0) needsForce.push(`${guard.rel}/ ${files} files (${guard.note})`)
  }

  const present = entries.filter((entry) => entry.files > 0)
  const total = present.reduce((sum, entry) => sum + entry.files, 0)
  say(`root ${root}`)
  for (const entry of present) say(`${label(entry)} ${entry.files} files`)
  if (keepGlossary) {
    const kept = entries.find((e) => GLOSSARY_TARGETS.includes(e.rel) && e.files > 0)
    if (kept) say(`keep ${kept.rel} (--keep-glossary)`)
  }
  if (needsForce.length > 0) say(`worth keeping — ${needsForce.join(', ')}`)
  for (const rel of NEVER_REMOVED) {
    const entry = await inspectTarget(root, rel)
    if (entry && entry.files > 0) say(`never removed ${label(entry)} ${entry.files} files`)
  }

  const base = { root, dryRun, needsForce, entries, removedFiles: 0 }
  if (total === 0 && needsForce.length === 0) {
    say('nothing to remove')
    return { ...base, exitCode: 0 }
  }
  if (holder && dryRun) {
    say(`a run is writing this project (pid ${holder.pid}, run ${holder.runId}) — dry run only`)
    return { ...base, lock: holder, exitCode: 0 }
  }
  if (holder) {
    say(`a run is writing this project (pid ${holder.pid}, run ${holder.runId}); stop it first`)
    return { ...base, refused: 'locked', lock: holder, exitCode: 1 }
  }
  if (!force && !dryRun && needsForce.length > 0) {
    say(`--force required to delete ${total} files; nothing removed`)
    return { ...base, refused: 'needs-force', exitCode: 1 }
  }
  if (dryRun) {
    say(`dry run — ${total} files would be removed, nothing deleted`)
    return { ...base, exitCode: 0 }
  }

  let removedFiles = 0
  for (const entry of entries) {
    if (entry.files === 0) continue
    if (keepGlossary && GLOSSARY_TARGETS.includes(entry.rel)) continue
    await rm(join(root, entry.rel), { recursive: true, force: true })
    entry.removed = true
    removedFiles += entry.files
    say(`removed ${label(entry)} ${entry.files} files`)
  }
  say(`removed ${removedFiles} files`)
  return { ...base, removedFiles, exitCode: 0 }
}

interface CliArgs {
  root?: string
  force: boolean
  dryRun: boolean
  keepGlossary: boolean
}

/** An unknown flag is an error: a typo must not silently change what gets deleted. */
function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { force: false, dryRun: false, keepGlossary: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === undefined) break
    if (arg === '--') continue // pnpm forwards the `--` separator verbatim
    if (arg === '--force') args.force = true
    else if (arg === '--dry-run') args.dryRun = true
    else if (arg === '--keep-glossary') args.keepGlossary = true
    else if (arg === '--root') args.root = argv[++i]
    else throw new Error(`unknown argument '${arg}' — ${USAGE}`)
  }
  return args
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    const args = parseArgs(process.argv.slice(2))
    const result = await cleanupProject({
      ...(args.root === undefined ? {} : { root: args.root }),
      force: args.force,
      dryRun: args.dryRun,
      keepGlossary: args.keepGlossary,
    })
    if (result.exitCode !== 0) process.exit(result.exitCode)
  } catch (err) {
    console.error(`cleanup: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}
