import { execFileSync, execSync, spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const script = resolve(import.meta.dirname, 'merge-worktree.sh')
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
}

function sh(cmd: string, cwd: string): string {
  return execSync(cmd, { cwd, env: GIT_ENV, stdio: 'pipe' }).toString()
}

const roots: string[] = []

/** Temp git repo on `main` plus a linked worktree on `feature` with one committed change. */
function setup(branch = 'main'): { repo: string; wt: string } {
  const root = mkdtempSync(join(tmpdir(), 'mw-'))
  roots.push(root)
  const repo = join(root, 'repo')
  mkdirSync(repo)
  sh('git init -q', repo)
  sh(`git checkout -q -b ${branch}`, repo)
  writeFileSync(join(repo, 'file.txt'), 'initial\n')
  sh('git add . && git commit -qm init', repo)
  const wt = join(root, 'wt')
  sh(`git worktree add -q ${wt} -b feature`, repo)
  writeFileSync(join(wt, 'file.txt'), 'feature\n')
  sh('git commit -qam feature', wt)
  return { repo, wt }
}

afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

/** Seed a stale Vite transform cache, ignored so it never reads as a dirty worktree. */
function seedViteCache(wt: string): void {
  writeFileSync(join(wt, '.gitignore'), 'node_modules/\n')
  sh('git add .gitignore && git commit -qm ignore-node-modules', wt)
  mkdirSync(join(wt, 'node_modules', '.vite', 'vitest'), { recursive: true })
  writeFileSync(join(wt, 'node_modules', '.vite', 'vitest', 'x.json'), '{}\n')
  mkdirSync(join(wt, 'packages', 'tools', 'node_modules', '.vite', 'vitest'), { recursive: true })
  writeFileSync(join(wt, 'packages', 'tools', 'node_modules', '.vite', 'vitest', 'y.json'), '{}\n')
}

describe('merge-worktree.sh', () => {
  it('rebases, ff-merges, then removes worktree and branch', () => {
    const { repo, wt } = setup()
    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
    expect(sh('git branch', repo)).not.toContain('feature')
    expect(sh('git log --oneline', repo)).toContain('feature')
  })

  it('rewrites a compose checkpoint subject to a conventional one (T624)', () => {
    const { repo, wt } = setup()
    sh('git branch -m feature feat/t582', wt)
    sh('git commit -q --allow-empty -m "wip(feat/t582): checkpoint before rebase onto main"', wt)
    const out = execFileSync('bash', [script, '--no-guardrails', wt, 'feat/t582'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    expect(sh('git log -1 --format=%s', repo)).toBe('chore(t582): compose work from feat/t582\n')
    // The checkpoint subject does not reach the base branch.
    expect(sh('git log --format=%s', repo)).not.toContain('wip(feat/t582)')
  })

  it('keeps a normal commit subject unchanged (T624)', () => {
    const { repo, wt } = setup()
    sh('git branch -m feature feat/t582', wt)
    const out = execFileSync('bash', [script, '--no-guardrails', wt, 'feat/t582'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    expect(sh('git log -1 --format=%s', repo)).toBe('feature\n')
  })

  it('refuses a dirty worktree and keeps it', () => {
    const { repo, wt } = setup()
    writeFileSync(join(wt, 'new.txt'), 'untracked\n')
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('DIRTY_WORKTREE')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
  })

  it('exits non-zero on rebase conflict, aborts rebase, and keeps worktree', () => {
    const { repo, wt } = setup()
    writeFileSync(join(repo, 'file.txt'), 'main change\n')
    sh('git commit -qam main-change', repo)
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('REBASE_CONFLICT')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
    // Rebase was aborted cleanly so the worktree is not stranded mid-rebase.
    expect(sh('git status --porcelain', wt)).toBe('')
  })

  it('reports MAIN_DIRTY instead of MERGE_FAIL when main has uncommitted changes', () => {
    const { repo, wt } = setup()
    writeFileSync(join(repo, 'file.txt'), 'dirty\n')
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('MAIN_DIRTY')
    expect(existsSync(wt)).toBe(true)
  })

  it('reports MAIN_NOT_ON_<base> when main checkout is not on base branch', () => {
    const { repo, wt } = setup()
    sh('git checkout -q -b other', repo)
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('MAIN_NOT_ON_main')
    expect(existsSync(wt)).toBe(true)
  })

  it('--wait gives up with MAIN_BUSY after its timeout', () => {
    const { repo, wt } = setup()
    writeFileSync(join(repo, 'file.txt'), 'dirty\n')
    const r = spawnSync('bash', [script, '--wait=1', wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('MAIN_BUSY')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
  })

  it('--wait polls until main working tree is clean, then merges', async () => {
    const { repo, wt } = setup()
    writeFileSync(join(repo, 'file.txt'), 'dirty\n')
    const child = spawn('bash', [script, '--wait=15', wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
    })
    let out = ''
    child.stdout.on('data', (d) => {
      out += String(d)
    })
    setTimeout(() => sh('git checkout -- file.txt', repo), 1200)
    const code = await new Promise<number | null>((resolveClose) => child.on('close', resolveClose))
    expect(code).toBe(0)
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
  })

  it('merges with board-only conflict/dirt on main and keeps main board flips', () => {
    const { repo, wt } = setup()
    mkdirSync(join(repo, 'docs'))
    writeFileSync(join(repo, 'docs', 'kanban.md'), '# board (base)\n')
    sh('git add . && git commit -qm board', repo)
    // Branch commits its own stale board edit, and main commits another board edit (rebase conflict on board only).
    sh('git rebase -q main', wt)
    writeFileSync(join(wt, 'docs', 'kanban.md'), '# board (branch edit)\n')
    sh('git commit -qam branch-board-edit', wt)
    writeFileSync(join(wt, 'file.txt'), 'feature+board\n')
    sh('git commit -qam feature-work', wt)
    writeFileSync(join(repo, 'docs', 'kanban.md'), '# board (main committed)\n')
    sh('git commit -qam main-board', repo)
    // Compose also flipped a row on main board without committing.
    writeFileSync(join(repo, 'docs', 'kanban.md'), '# board (main flip)\n')

    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
    expect(sh('git status --porcelain', repo)).toContain('docs/kanban.md')
    expect(readFileSync(join(repo, 'docs', 'kanban.md'), 'utf8')).toBe('# board (main flip)\n')
    expect(sh('git show :file.txt', repo)).toBe('feature+board\n')
  })

  it('merges while main holds an uncommitted plan-file edit, leaving that edit uncommitted (T570)', () => {
    const { repo, wt } = setup()
    // docs/plans/ is gitignored yet its files are force-added, so the edit is a tracked change.
    mkdirSync(join(repo, 'docs', 'plans'), { recursive: true })
    writeFileSync(join(repo, 'docs', 'plans', 'T570.md'), '# plan\n')
    writeFileSync(join(repo, '.gitignore'), 'docs/plans/\n')
    sh('git add .gitignore && git add -f docs/plans/T570.md && git commit -qm plan', repo)
    writeFileSync(join(repo, 'docs', 'plans', 'T570.md'), '# plan (uncommitted result)\n')

    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
    expect(sh('git status --porcelain', repo)).toContain('docs/plans/T570.md')
    expect(sh('git log -1 --name-only', repo)).not.toContain('docs/plans')
    expect(readFileSync(join(repo, 'docs', 'plans', 'T570.md'), 'utf8')).toBe(
      '# plan (uncommitted result)\n',
    )
  })

  it('keeps MAIN_DIRTY when main holds an uncommitted source-file edit (T570)', () => {
    const { repo, wt } = setup()
    mkdirSync(join(repo, 'src'), { recursive: true })
    writeFileSync(join(repo, 'src', 'app.ts'), 'export const value = 1\n')
    sh('git add . && git commit -qm source', repo)
    writeFileSync(join(repo, 'src', 'app.ts'), 'export const value = 2\n')

    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('MAIN_DIRTY')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
  })

  it('supports AT_BASE_BRANCH override for non-main base branches', () => {
    const { repo, wt } = setup('trunk')
    const env = { ...GIT_ENV, AT_BASE_BRANCH: 'trunk' }
    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
  })

  it('runs default guardrails when worktree has package.json + node_modules, and blocks on failure', () => {
    const { repo, wt } = setup()
    writeFileSync(join(wt, 'package.json'), '{}')
    sh('git add package.json && git commit -qm package', wt)
    mkdirSync(join(wt, 'node_modules'))
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env: GIT_ENV,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('GUARDRAIL_FAIL')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
  })

  it('default guardrails run the size gate (T633)', () => {
    const { repo, wt } = setup()
    writeFileSync(join(wt, 'package.json'), '{}')
    sh('git add package.json && git commit -qm package', wt)
    mkdirSync(join(wt, 'node_modules'))
    const scratch = mkdtempSync(join(tmpdir(), 'mw-size-ok-'))
    roots.push(scratch)
    const log = join(scratch, 'calls.log')
    const bin = join(scratch, 'bin')
    mkdirSync(bin)
    const fakePnpm = join(bin, 'pnpm')
    writeFileSync(fakePnpm, `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >>"${log}"\nexit 0\n`)
    chmodSync(fakePnpm, 0o755)
    const env: NodeJS.ProcessEnv = {
      ...GIT_ENV,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      AT_MERGE_GUARDRAILS: undefined,
    }
    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    const calls = readFileSync(log, 'utf8')
    expect(calls).toContain('lint:size')
    expect(calls).toContain('build:heavy')
    expect(calls).toContain('test:heavy')
  })

  it('blocks the merge when the size gate fails (T633)', () => {
    const { repo, wt } = setup()
    writeFileSync(join(wt, 'package.json'), '{}')
    sh('git add package.json && git commit -qm package', wt)
    mkdirSync(join(wt, 'node_modules'))
    const scratch = mkdtempSync(join(tmpdir(), 'mw-size-fail-'))
    roots.push(scratch)
    const log = join(scratch, 'calls.log')
    const bin = join(scratch, 'bin')
    mkdirSync(bin)
    const fakePnpm = join(bin, 'pnpm')
    writeFileSync(
      fakePnpm,
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >>"${log}"\ncase "$1" in\n  lint:size) echo "packages/tools/src/modification/chapter-translator.ts: 607 lines (error, limit 600)"; exit 1 ;;\nesac\nexit 0\n`,
    )
    chmodSync(fakePnpm, 0o755)
    const env: NodeJS.ProcessEnv = {
      ...GIT_ENV,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      AT_MERGE_GUARDRAILS: undefined,
    }
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('GUARDRAIL_FAIL: pnpm lint:size')
    expect(r.stdout).toContain('607 lines')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
    // The cheap gate fails before the build and the test suite spend minutes.
    const calls = readFileSync(log, 'utf8')
    expect(calls).not.toContain('build:heavy')
    expect(calls).not.toContain('test:heavy')
  })

  it('runs AT_MERGE_GUARDRAILS in the worktree after rebase, and blocks on failure', () => {
    const { repo, wt } = setup()
    const env = { ...GIT_ENV, AT_MERGE_GUARDRAILS: 'false' }
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('GUARDRAIL_FAIL')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
  })

  it('a passing AT_MERGE_GUARDRAILS lets the merge through', () => {
    const { repo, wt } = setup()
    const env = { ...GIT_ENV, AT_MERGE_GUARDRAILS: 'test -f file.txt' }
    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
  })

  it('--no-guardrails skips even a failing guardrail', () => {
    const { repo, wt } = setup()
    const env = { ...GIT_ENV, AT_MERGE_GUARDRAILS: 'false' }
    const out = execFileSync('bash', [script, '--no-guardrails', wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
  })

  it('retries a vitest guardrail that exits 1 with a fully green suite (RPC flake), then merges', () => {
    const { repo, wt } = setup()
    const scratch = mkdtempSync(join(tmpdir(), 'mw-flake-'))
    roots.push(scratch)
    const marker = join(scratch, 'flake-marker')
    const fake = join(scratch, 'fake-vitest.sh')
    writeFileSync(
      fake,
      `#!/usr/bin/env bash\nif [ -f "${marker}" ]; then echo "Tests  3020 passed | 5 skipped (3025)"; exit 0; fi\ntouch "${marker}"\necho "Tests  3020 passed | 5 skipped (3025)"\necho "Errors  1 error"\nexit 1\n`,
    )
    chmodSync(fake, 0o755)
    const env = { ...GIT_ENV, AT_MERGE_GUARDRAILS: `${fake} vitest run tests/` }
    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(out).toContain('known RPC flake')
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
  })

  it('does not retry a vitest guardrail whose suite actually failed, and names the failing test (T630)', () => {
    const { repo, wt } = setup()
    const scratch = mkdtempSync(join(tmpdir(), 'mw-fail-'))
    roots.push(scratch)
    const fake = join(scratch, 'fake-vitest-fail.sh')
    writeFileSync(
      fake,
      '#!/usr/bin/env bash\n' +
        'echo " FAIL  packages/webui/tests/x.test.ts > renders the board"\n' +
        'echo "@mt/webui:test:  FAIL  packages/webui/tests/y.test.ts > prefixed line"\n' +
        'echo "Tests  1 failed | 3019 passed"\n' +
        'echo "Failed: @mt/webui#test"\n' +
        'exit 1\n',
    )
    chmodSync(fake, 0o755)
    const env = { ...GIT_ENV, AT_MERGE_GUARDRAILS: `${fake} vitest run tests/` }
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).not.toContain('known RPC flake')
    expect(r.stdout).toContain('[guard] failing tests:')
    expect(r.stdout).toContain('packages/webui/tests/x.test.ts > renders the board')
    expect(r.stdout).toContain('packages/webui/tests/y.test.ts > prefixed line')
    expect(r.stdout).toContain('Failed: @mt/webui#test')
    expect(r.stdout).toContain('GUARDRAIL_FAIL')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
  })

  it('rebases and re-runs guardrails when the base advances during the gate, then merges (T557)', () => {
    const { repo, wt } = setup()
    const scratch = mkdtempSync(join(tmpdir(), 'mw-race-'))
    roots.push(scratch)
    const marker = join(scratch, 'raced')
    const fake = join(scratch, 'advance-once.sh')
    // First guardrail run lands a concurrent merge on main; later runs stay quiet.
    writeFileSync(
      fake,
      `#!/usr/bin/env bash\nif [ ! -f "${marker}" ]; then\n  touch "${marker}"\n  git -C "${repo}" commit -q --allow-empty -m concurrent-merge\nfi\nexit 0\n`,
    )
    chmodSync(fake, 0o755)
    const env = { ...GIT_ENV, AT_MERGE_GUARDRAILS: fake }
    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(out).toContain('MERGE_RETRY')
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
    expect(sh('git log --oneline', repo)).toContain('concurrent-merge')
    expect(sh('git log --oneline', repo)).toContain('feature')
  })

  it('queues concurrent merges through the shared heavy-run lock (T608)', async () => {
    const a = setup()
    const b = setup()
    for (const { wt } of [a, b]) {
      writeFileSync(join(wt, 'package.json'), '{}')
      sh('git add package.json && git commit -qm package', wt)
      mkdirSync(join(wt, 'node_modules'))
    }

    const scratch = mkdtempSync(join(tmpdir(), 'mw-heavy-'))
    roots.push(scratch)
    const state = join(scratch, 'state')
    mkdirSync(state)
    const workload = join(scratch, 'workload.sh')
    writeFileSync(
      workload,
      `#!/usr/bin/env bash
state="${state}"
{
  flock 9
  active=$(cat "$state/active" 2>/dev/null || echo 0)
  active=$((active + 1))
  printf '%s\\n' "$active" >"$state/active"
  max=$(cat "$state/max" 2>/dev/null || echo 0)
  if [ "$active" -gt "$max" ]; then printf '%s\\n' "$active" >"$state/max"; fi
} 9>"$state/lock"
sleep 0.4
{
  flock 9
  active=$(cat "$state/active" 2>/dev/null || echo 0)
  printf '%s\\n' $((active - 1)) >"$state/active"
} 9>"$state/lock"
`,
    )
    chmodSync(workload, 0o755)

    const bin = join(scratch, 'bin')
    mkdirSync(bin)
    const fakePnpm = join(bin, 'pnpm')
    const heavyRun = resolve(import.meta.dirname, 'heavy-run.sh')
    writeFileSync(
      fakePnpm,
      `#!/usr/bin/env bash
case "$1" in
  build:heavy | test:heavy) exec "${heavyRun}" "${workload}" ;;
  *) exit 0 ;;
esac
`,
    )
    chmodSync(fakePnpm, 0o755)

    const env: NodeJS.ProcessEnv = {
      ...GIT_ENV,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      HEAVY_SLOTS: '1',
      HEAVY_LOCK_DIR: join(scratch, 'lock'),
      HEAVY_WAIT_SECS: '120',
    }
    // An outer heavy-run.sh or compose job must not bypass the lock this test asserts on.
    env.HEAVY_RUN_HELD = undefined
    env.AT_MERGE_GUARDRAILS = undefined

    const merged = await Promise.all(
      [a, b].map(
        ({ repo, wt }) =>
          new Promise<{ code: number | null; out: string }>((resolveClose) => {
            const child = spawn('bash', [script, wt, 'feature'], { cwd: repo, env })
            let out = ''
            child.stdout.on('data', (d) => {
              out += String(d)
            })
            child.stderr.on('data', (d) => {
              out += String(d)
            })
            child.on('close', (code) => resolveClose({ code, out }))
          }),
      ),
    )

    for (const { code, out } of merged) {
      expect(code).toBe(0)
      expect(out).toContain('[guard] pnpm build:heavy')
      expect(out).toContain('[guard] pnpm test:heavy')
      expect(out).toContain('MERGED')
    }
    expect(readFileSync(join(state, 'max'), 'utf8').trim()).toBe('1')
    expect(existsSync(a.wt)).toBe(false)
    expect(existsSync(b.wt)).toBe(false)
  })

  it('emits MERGE_RACE and keeps the worktree when the base keeps advancing (T557)', () => {
    const { repo, wt } = setup()
    const scratch = mkdtempSync(join(tmpdir(), 'mw-race-loop-'))
    roots.push(scratch)
    const fake = join(scratch, 'advance-always.sh')
    writeFileSync(
      fake,
      `#!/usr/bin/env bash\ngit -C "${repo}" commit -q --allow-empty -m race-advance\nexit 0\n`,
    )
    chmodSync(fake, 0o755)
    const env = { ...GIT_ENV, AT_MERGE_GUARDRAILS: fake }
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('MERGE_RETRY')
    expect(r.stdout).toContain('MERGE_RACE')
    expect(existsSync(wt)).toBe(true)
    expect(sh('git branch', repo)).toContain('feature')
    expect(sh('git log --oneline', repo)).not.toContain('feature')
  })

  it('drops a stale Vite transform cache after the rebase, before the guardrails (T553)', () => {
    const { repo, wt } = setup()
    seedViteCache(wt)
    const env = { ...GIT_ENV, AT_MERGE_GUARDRAILS: 'false' }
    const r = spawnSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[cache] dropped stale Vite transform caches')
    expect(r.stdout).toContain('node_modules/.vite')
    expect(r.stdout).toContain('packages/tools/node_modules/.vite')
    expect(r.stdout).toContain('GUARDRAIL_FAIL')
    expect(existsSync(join(wt, 'node_modules', '.vite'))).toBe(false)
    expect(existsSync(join(wt, 'packages', 'tools', 'node_modules', '.vite'))).toBe(false)
    expect(existsSync(wt)).toBe(true)
  })

  it('drops the Vite cache before a passing guardrail and the merge (T553)', () => {
    const { repo, wt } = setup()
    seedViteCache(wt)
    const env = {
      ...GIT_ENV,
      AT_MERGE_GUARDRAILS:
        'test ! -d node_modules/.vite && test ! -d packages/tools/node_modules/.vite',
    }
    const out = execFileSync('bash', [script, wt, 'feature'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    })
    expect(out).toContain('[cache] dropped stale Vite transform caches')
    expect(out).toContain('MERGED')
    expect(existsSync(wt)).toBe(false)
  })
})
