import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type CleanupOptions, cleanupProject } from '../scripts/cleanup.js'
import { SAMPLE_DIR, TSX_BIN } from './helpers.js'

/** A finished book (12 generated files) plus what a cleanup must never take. */
const BOOK_FILES = [
  'chapters/.gitkeep',
  'chapters/normalized/chapter1.md',
  'chapters/normalized/chapter2.md',
  'chapters/ru/chapter1.md',
  'chapters/schema/chapter1.summary.md',
  'chapters/book/book.md',
  'chapters/book/book.json',
  'chapters/filtered/cleanup/chapter1.md',
  'chapters/titles.json',
  'chapters/glossary.json',
  'chapters/names.json',
  'runs/A/chapters/ru/chapter1.md',
  'runs/A/meta.json',
  '.mt/runs/x/checkpoint.json',
  '.mt/vault.json',
  '.mt-translate-prompts.jsonl',
]

/** Generated files in `BOOK_FILES`, i.e. the removal total. */
const GENERATED = 12

const roots: string[] = []

/** Throwaway project root holding `files`. */
async function makeRoot(files: string[] = BOOK_FILES): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-cleanup-'))
  roots.push(root)
  for (const rel of files) {
    const path = join(root, rel)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, `${rel}\n`, 'utf-8')
  }
  return root
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  )
}

/** One run, with its report lines collected. */
async function runOnce(root: string, options: CleanupOptions = {}) {
  const lines: string[] = []
  const result = await cleanupProject({ ...options, root, log: (line) => lines.push(line) })
  return { result, lines }
}

/** The CLI exactly as `pnpm run cleanup` calls it, aimed at a temp root. */
function runCli(root: string, args: string[]): { status: number | null; out: string } {
  const proc = spawnSync(TSX_BIN, ['scripts/cleanup.ts', '--root', root, ...args], {
    cwd: SAMPLE_DIR,
    encoding: 'utf-8',
    env: process.env,
  })
  return { status: proc.status, out: `${proc.stdout}${proc.stderr}` }
}

function lockFile(root: string, pid: number): string {
  return JSON.stringify(
    {
      runId: 'run-held',
      pid,
      startedAt: new Date().toISOString(),
      cwd: root,
      pipelineId: 'practical-translation',
    },
    null,
    2,
  )
}

async function withLock(root: string, pid: number): Promise<void> {
  await mkdir(join(root, '.mt'), { recursive: true })
  await writeFile(join(root, '.mt/run.lock'), lockFile(root, pid), 'utf-8')
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('cleanupProject', () => {
  it('refuses without --force when a finished book exists and deletes nothing', async () => {
    const root = await makeRoot()
    const { result, lines } = await runOnce(root)

    expect(result.exitCode).toBe(1)
    expect(result.refused).toBe('needs-force')
    expect(result.removedFiles).toBe(0)
    expect(result.needsForce).toEqual([
      'chapters/book/ 2 files (an assembled book)',
      'chapters/ru/ 1 files (translated chapters)',
      'runs/ 2 files (run backups)',
    ])
    expect(lines).toContain('cleanup: chapters/normalized/ 2 files')
    expect(lines).toContain('cleanup: never removed runs/ 2 files')
    expect(lines).toContain('cleanup: never removed chapters/names.json 1 files')
    expect(lines).toContain(
      `cleanup: --force required to delete ${GENERATED} files; nothing removed`,
    )
    for (const rel of BOOK_FILES) {
      await expect(exists(join(root, rel))).resolves.toBe(true)
    }
  })

  it('removes the generated tree with --force and keeps runs/, names.json and .gitkeep', async () => {
    const root = await makeRoot()
    const { result } = await runOnce(root, { force: true })

    expect(result.exitCode).toBe(0)
    expect(result.refused).toBeUndefined()
    expect(result.removedFiles).toBe(GENERATED)
    expect(result.entries.filter((entry) => entry.removed).map((entry) => entry.rel)).toEqual([
      'chapters/normalized',
      'chapters/ru',
      'chapters/schema',
      'chapters/book',
      'chapters/filtered',
      '.mt',
      'chapters/titles.json',
      'chapters/glossary.json',
      '.mt-translate-prompts.jsonl',
    ])
    for (const rel of ['chapters/.gitkeep', 'chapters/names.json', 'runs/A/meta.json']) {
      await expect(exists(join(root, rel))).resolves.toBe(true)
    }
    for (const rel of ['chapters/normalized', 'chapters/ru', 'chapters/book', '.mt']) {
      await expect(exists(join(root, rel))).resolves.toBe(false)
    }
  })

  it('deletes nothing on --dry-run, even with --force', async () => {
    const root = await makeRoot()
    const { result, lines } = await runOnce(root, { dryRun: true, force: true })

    expect(result.exitCode).toBe(0)
    expect(result.removedFiles).toBe(0)
    expect(result.entries.every((entry) => !entry.removed)).toBe(true)
    expect(lines).toContain(
      `cleanup: dry run — ${GENERATED} files would be removed, nothing deleted`,
    )
    for (const rel of BOOK_FILES) {
      await expect(exists(join(root, rel))).resolves.toBe(true)
    }
  })

  it.each([false, true])('refuses while a live run holds the lock, force=%s', async (force) => {
    const root = await makeRoot()
    await withLock(root, process.pid)

    const { result, lines } = await runOnce(root, { force })
    expect(result.exitCode).toBe(1)
    expect(result.refused).toBe('locked')
    expect(result.lock?.runId).toBe('run-held')
    expect(result.removedFiles).toBe(0)
    expect(lines.some((line) => line.includes('a run is writing this project'))).toBe(true)
    await expect(exists(join(root, 'chapters/book/book.md'))).resolves.toBe(true)
    await expect(exists(join(root, '.mt/run.lock'))).resolves.toBe(true)
  })

  it('reports the live run on --dry-run instead of refusing', async () => {
    const root = await makeRoot()
    await withLock(root, process.pid)

    const { result, lines } = await runOnce(root, { dryRun: true })
    expect(result.exitCode).toBe(0)
    expect(result.refused).toBeUndefined()
    expect(lines.some((line) => line.includes('dry run only'))).toBe(true)
    await expect(exists(join(root, 'chapters/book/book.md'))).resolves.toBe(true)
  })

  it('ignores a stale lock left by a crashed run', async () => {
    const root = await makeRoot()
    // spawnSync has reaped this child, so its pid is dead: the lock is stale.
    const dead = spawnSync('sleep', ['0']).pid
    expect(dead).toBeGreaterThan(0)
    await withLock(root, dead ?? 1)

    const { result } = await runOnce(root, { force: true })
    expect(result.refused).toBeUndefined()
    expect(result.exitCode).toBe(0)
    await expect(exists(join(root, '.mt'))).resolves.toBe(false)
  })

  it('preserves the pinned glossary with --keep-glossary, and never touches names.json', async () => {
    const root = await makeRoot()
    const { result, lines } = await runOnce(root, { force: true, keepGlossary: true })

    expect(result.exitCode).toBe(0)
    expect(result.removedFiles).toBe(GENERATED - 1)
    expect(result.entries.find((entry) => entry.rel === 'chapters/glossary.json')?.removed).toBe(
      false,
    )
    expect(lines).toContain('cleanup: keep chapters/glossary.json (--keep-glossary)')
    await expect(exists(join(root, 'chapters/glossary.json'))).resolves.toBe(true)
    await expect(exists(join(root, 'chapters/names.json'))).resolves.toBe(true)
    await expect(exists(join(root, 'chapters/titles.json'))).resolves.toBe(false)
  })

  it('proceeds without --force when nothing worth keeping exists', async () => {
    const root = await makeRoot(['chapters/normalized/chapter1.md', '.mt/runs/x/checkpoint.json'])
    const { result } = await runOnce(root)

    expect(result.needsForce).toEqual([])
    expect(result.exitCode).toBe(0)
    expect(result.removedFiles).toBe(2)
    await expect(exists(join(root, 'chapters/normalized'))).resolves.toBe(false)
  })

  it('is a no-op on an empty root', async () => {
    const root = await makeRoot([])
    const { result, lines } = await runOnce(root, { force: true })

    expect(result.exitCode).toBe(0)
    expect(result.removedFiles).toBe(0)
    expect(lines).toContain('cleanup: nothing to remove')
    expect(await readdir(root)).toEqual([])
  })
})

describe('cleanup CLI', () => {
  it('exits 1 and prints the counts without --force', async () => {
    const root = await makeRoot()
    const cli = runCli(root, [])

    expect(cli.status).toBe(1)
    expect(cli.out).toContain('cleanup: chapters/ru/ 1 files')
    expect(cli.out).toContain(`--force required to delete ${GENERATED} files`)
    await expect(exists(join(root, 'chapters/book/book.md'))).resolves.toBe(true)
  })

  it('exits 0 and deletes nothing on --dry-run', async () => {
    const root = await makeRoot()
    const cli = runCli(root, ['--dry-run', '--force'])

    expect(cli.status).toBe(0)
    expect(cli.out).toContain(`dry run — ${GENERATED} files would be removed`)
    await expect(exists(join(root, '.mt'))).resolves.toBe(true)
  })

  it('tolerates the literal "--" pnpm forwards before the flags', async () => {
    const root = await makeRoot()
    const cli = runCli(root, ['--', '--dry-run', '--force'])

    expect(cli.status).toBe(0)
    expect(cli.out).toContain(`dry run — ${GENERATED} files would be removed`)
  })

  it('rejects an unknown flag instead of guessing', async () => {
    const root = await makeRoot()
    const cli = runCli(root, ['--force-all'])

    expect(cli.status).toBe(1)
    expect(cli.out).toContain("unknown argument '--force-all'")
    await expect(exists(join(root, 'chapters/book/book.md'))).resolves.toBe(true)
  })
})
