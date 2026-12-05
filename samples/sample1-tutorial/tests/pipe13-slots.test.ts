import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BASE_ENV, MT_BIN, SAMPLE_DIR } from './helpers.js'

const PIPE = join(SAMPLE_DIR, 'pipelines', 'pipe13-slots.ts')

let root = ''

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf-8', stdio: 'pipe' })
}

function runPipe(): string {
  return execFileSync(process.execPath, [MT_BIN, 'run', PIPE], {
    cwd: root,
    encoding: 'utf-8',
    stdio: 'pipe',
    env: BASE_ENV,
    timeout: 60_000,
  })
}

/**
 * Throwaway git project: the sample's `chapters/slots.md` target is gitignored inside the
 * checkout, so the commit path of the explicit slot template is only visible in a repo that
 * does not ignore the output. Pipeline code stays in the sample dir; only the project root
 * (cwd) and `mt.json` are temporary.
 */
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mt-pipe13-'))
  // `NODE_OPTIONS=--import tsx` and the slot module imports resolve from the run cwd; the
  // package.json keeps the temp `.ts` files ESM (otherwise tsx requires @mt/core, which is
  // import-only).
  await symlink(join(SAMPLE_DIR, 'node_modules'), join(root, 'node_modules'), 'dir')
  await writeFile(join(root, 'package.json'), '{"type":"module"}\n', 'utf-8')
  // The md target writes into an existing directory (as `chapters/` does in the sample).
  await mkdir(join(root, 'chapters'), { recursive: true })
  await writeFile(join(root, '.gitignore'), 'node_modules\n.mt/\npackage.json\n', 'utf-8')
  git(['init', '-q'])
  git(['config', 'user.email', 'sample@example.com'])
  git(['config', 'user.name', 'Sample'])
  await writeFile(join(root, 'README.md'), '# throwaway repo\n', 'utf-8')
  git(['add', 'README.md', '.gitignore'])
  git(['commit', '-q', '-m', 'baseline'])
})

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})

describe('pipe13 slots', () => {
  it('runs the plain host inside the git template and commits once', async () => {
    const stdout = runPipe()

    expect(stdout).toContain('pipe13 slot line')
    expect(await readFile(join(root, 'chapters', 'slots.md'), 'utf-8')).toBe(
      'slot line 1\nslot line 2\nslot line 3\n',
    )

    // Baseline plus exactly one scoped commit from this run.
    expect(git(['rev-list', '--count', 'HEAD']).trim()).toBe('2')
    expect(git(['log', '-1', '--format=%s']).trim()).toBe('mt(pipe13-slots): slot line 3')

    const changed = git(['show', '--name-only', '--format=', 'HEAD'])
      .split('\n')
      .filter((line) => line !== '')
    expect(changed).toEqual(['chapters/slots.md'])
    expect(git(['status', '--porcelain']).trim()).toBe('')
  })
})
