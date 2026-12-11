import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { BASE_ENV, MT_BIN, SAMPLE_DIR, writeFileAt } from './helpers.js'

const BOOK2 = resolve(SAMPLE_DIR, '..', '..', 'books', 'book2')
/** Two real chapters keep the IT fast; every pipe narrows through the same env. */
const NARROWED = { MT_ONLY_CHAPTERS: '1,2' }

interface PipeRun {
  /** Pipeline module in this sample. */
  readonly file: string
  /** Named export to run. */
  readonly pipeline: string
  /** Pipeline id, used by the generated commit subject. */
  readonly id: string
  /** Output root the commit may touch. */
  readonly root: string
}

const STATS: PipeRun = {
  file: '01-normalization.ts',
  pipeline: 'stats',
  id: 'practical-stats',
  root: 'chapters/schema',
}
const SPLIT: PipeRun = {
  file: '01-normalization.ts',
  pipeline: 'split',
  id: 'practical-split',
  root: 'chapters',
}
const SIGNALS: PipeRun = {
  file: '01-normalization.ts',
  pipeline: 'quality',
  id: 'practical-quality-signals',
  root: 'chapters',
}
const QUALITY: PipeRun = {
  file: '03-preparation.ts',
  pipeline: 'quality',
  id: 'practical-quality',
  root: 'chapters',
}
const CLEANUP: PipeRun = {
  file: '01-normalization.ts',
  pipeline: 'cleanup',
  id: 'practical-filter-cleanup',
  root: 'chapters/filtered/cleanup',
}

/**
 * The pipes whose root `.to()` the slot template wraps. Pipes that end in a subflow whose
 * child writes (`summary`, `ner`, `vocabulary`, `glossary`, `glossaryIndex`, `assemble`) have
 * no root target; the binding wraps the terminal subflow child's target. `translateTitles`
 * has no output target and stays plain.
 */
const PIPE_RUNS: readonly PipeRun[] = [STATS, SPLIT, SIGNALS, QUALITY, CLEANUP]

const roots: string[] = []

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: 'pipe' })
}

function runPipe(cwd: string, run: PipeRun): string {
  return execFileSync(
    process.execPath,
    [MT_BIN, 'run', join(SAMPLE_DIR, 'pipelines', run.file), '--pipeline', run.pipeline],
    {
      cwd,
      encoding: 'utf-8',
      stdio: 'pipe',
      env: { ...BASE_ENV, ...NARROWED },
      timeout: 60_000,
    },
  )
}

/**
 * Temp project that runs this sample's pipes against `books/book2`, with the git slot binding
 * enabled. Pipeline code stays in the sample dir (only the project root and `mt.json` are
 * temporary); `slots/git.ts` is copied so the binding path is the real one.
 */
async function buildProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-slot-git-'))
  roots.push(root)
  // `NODE_OPTIONS=--import tsx` and the slot module's imports resolve from the run cwd; the
  // package.json keeps the temp `.ts` files ESM (otherwise tsx requires @mt/core, which is
  // import-only).
  await symlink(join(SAMPLE_DIR, 'node_modules'), join(root, 'node_modules'), 'dir')
  await writeFileAt(join(root, 'package.json'), '{"type":"module"}\n')
  await writeFileAt(
    join(root, 'slots', 'git.ts'),
    await readFile(join(SAMPLE_DIR, 'slots', 'git.ts'), 'utf-8'),
  )
  await writeFileAt(
    join(root, 'chapters', 'names.json'),
    await readFile(join(SAMPLE_DIR, 'chapters', 'names.json'), 'utf-8'),
  )
  await writeFileAt(
    join(root, 'mt.json'),
    `${JSON.stringify(
      {
        meta: { slot: 'main' },
        slots: {
          git: { from: './slots/git.ts', pipelines: ['*'], exclude: [], enabled: true },
        },
        project: { name: 'mt-slot-git-fixture' },
        uris: {
          book2: `chapter://${BOOK2}`,
          chapters: 'md://./chapters',
          ru: 'md://./chapters/ru',
          schema: 'md://./chapters/schema',
          'ru-chapters': 'chapter://./chapters/ru',
          normalized: 'chapter://./chapters/normalized',
        },
        settings: { 'llm.tool': 'mock' },
      },
      null,
      2,
    )}\n`,
  )
  return root
}

/** Turn the fixture into a git repo with a baseline commit and one unrelated staged file. */
async function initRepo(root: string): Promise<void> {
  // Fixture scaffolding only: the outputs under chapters/ stay tracked so the commits show.
  await writeFile(
    join(root, '.gitignore'),
    'node_modules\n.mt/\nmt.json\npackage.json\nslots/\n',
    'utf-8',
  )
  git(root, ['init', '-q'])
  git(root, ['config', 'user.email', 'sample@example.com'])
  git(root, ['config', 'user.name', 'Sample'])
  await writeFileAt(join(root, 'README.md'), '# fixture\n')
  git(root, ['add', '.gitignore', 'README.md'])
  git(root, ['commit', '-q', '-m', 'baseline'])
  await writeFileAt(join(root, 'notes.txt'), 'unrelated work in progress\n')
  git(root, ['add', 'notes.txt'])
}

afterAll(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('mt.json slots.git binding', () => {
  it('commits exactly once per bound pipe run, scoped to its output root', async () => {
    const root = await buildProject()
    await initRepo(root)

    for (const run of PIPE_RUNS) {
      const before = Number(git(root, ['rev-list', '--count', 'HEAD']).trim())
      runPipe(root, run)
      const after = Number(git(root, ['rev-list', '--count', 'HEAD']).trim())
      expect(after, `${run.pipeline} commit count`).toBe(before + 1)

      const subject = git(root, ['log', '-1', '--format=%s']).trim()
      expect(subject.startsWith(`mt(${run.id}): `), subject).toBe(true)

      const files = git(root, ['show', '--name-only', '--format=', 'HEAD'])
        .split('\n')
        .filter((line) => line !== '')
      expect(files.length, `${run.pipeline} committed files`).toBeGreaterThan(0)
      for (const file of files) {
        expect(
          file === run.root || file.startsWith(`${run.root}/`),
          `${run.pipeline}: ${file}`,
        ).toBe(true)
      }
    }

    // One commit per run inside the sample's output tree, nothing swept in besides.
    expect(git(root, ['rev-list', '--count', 'HEAD', '--', 'chapters']).trim()).toBe(
      String(PIPE_RUNS.length),
    )
    // The pre-staged unrelated file is still staged and never committed.
    expect(git(root, ['status', '--porcelain']).trim()).toBe('A  notes.txt')
    expect(git(root, ['diff', '--cached', '--name-only']).trim()).toBe('notes.txt')
    expect(git(root, ['log', '--format=%H', '--', 'notes.txt']).trim()).toBe('')
  }, 240_000)

  it('chains reads: quality reads the sidecar written by the earlier pipes', async () => {
    const root = await buildProject()
    await initRepo(root)
    runPipe(root, STATS)
    const stats = join(root, 'chapters', 'schema', 'stats.json')
    expect(await readFile(stats, 'utf-8')).toContain('"book"')
    // Phase 01 writes the canonical book; its quality pass then stores the CPU signals in the
    // schema sidecar, so the chapters themselves stay untouched.
    runPipe(root, SPLIT)
    runPipe(root, SIGNALS)

    // Phase 03 reads those rows, never stats.json: deleting the stats artefact must not change
    // the result.
    await rm(stats)
    runPipe(root, QUALITY)
    expect(await readFile(join(root, 'chapters', 'schema', 'quality.json'), 'utf-8')).toContain(
      '"verdict"',
    )
  }, 240_000)
})

describe('slot git binding without a repository', () => {
  it('runs green and journals the run to .mt/history.jsonl', async () => {
    const root = await buildProject()
    runPipe(root, STATS)

    const rows = (await readFile(join(root, '.mt', 'history.jsonl'), 'utf-8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      pipelineId: 'practical-stats',
      // The alias is expanded before it reaches the wrapper.
      target: 'md://./chapters/schema',
    })
    expect(String(rows[0]?.message)).toMatch(/^mt\(practical-stats\): /)
    expect(Number(rows[0]?.count)).toBeGreaterThan(0)
    expect(await readFile(join(root, 'chapters', 'schema', 'stats.json'), 'utf-8')).toContain(
      '"book"',
    )
  }, 120_000)
})
