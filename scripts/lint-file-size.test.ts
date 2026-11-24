import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  KINDS,
  type KindConfig,
  collectViolations,
  countLines,
  globToRegExp,
  partitionViolations,
} from './lint-file-size'

const SCRIPT = join(__dirname, 'lint-file-size.ts')
const TSX = join(__dirname, '..', 'node_modules', '.bin', 'tsx')

function lines(count: number): string {
  return Array.from({ length: count }, (_, i) => `line ${i + 1}`).join('\n')
}

function write(root: string, rel: string, count: number): void {
  const abs = join(root, rel)
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, lines(count))
}

function run(args: string[], cwd: string): { code: number; stdout: string } {
  try {
    const stdout = execFileSync(TSX, [SCRIPT, ...args], { cwd, encoding: 'utf8' })
    return { code: 0, stdout }
  } catch (error) {
    const err = error as { status?: number; stdout?: string }
    return { code: err.status ?? 1, stdout: err.stdout ?? '' }
  }
}

describe('globToRegExp', () => {
  it('matches ** across segments', () => {
    const re = globToRegExp('docs/**/*.md')
    expect(re.test('docs/a.md')).toBe(true)
    expect(re.test('docs/x/y/b.md')).toBe(true)
    expect(re.test('docs/x/y/b.txt')).toBe(false)
    expect(re.test('other/a.md')).toBe(false)
  })

  it('matches single * within one segment', () => {
    const re = globToRegExp('samples/*/README.md')
    expect(re.test('samples/sample1/README.md')).toBe(true)
    expect(re.test('samples/a/b/README.md')).toBe(false)
  })

  it('matches root files and *.ignore.md', () => {
    expect(globToRegExp('README.md').test('README.md')).toBe(true)
    expect(globToRegExp('README.md').test('docs/README.md')).toBe(false)
    expect(globToRegExp('**/*.ignore.md').test('docs/x.ignore.md')).toBe(true)
    expect(globToRegExp('**/*.ignore.md').test('x.ignore.md')).toBe(true)
  })
})

describe('countLines', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lint-size-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('counts physical lines with and without trailing newline', () => {
    writeFileSync(join(root, 'a.md'), 'a\nb\nc\n')
    writeFileSync(join(root, 'b.md'), 'a\nb\nc')
    writeFileSync(join(root, 'c.md'), '')
    expect(countLines(join(root, 'a.md'))).toBe(3)
    expect(countLines(join(root, 'b.md'))).toBe(3)
    expect(countLines(join(root, 'c.md'))).toBe(0)
  })
})

describe('collectViolations boundaries', () => {
  let root: string
  const config: KindConfig = {
    kind: 'md',
    warn: 150,
    error: 300,
    globs: ['docs/**/*.md'],
    ignores: [],
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lint-size-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('150 lines is clean, 151 warns, 300 warns, 301 errors', () => {
    write(root, 'docs/ok.md', 150)
    write(root, 'docs/warn1.md', 151)
    write(root, 'docs/warn2.md', 300)
    write(root, 'docs/err.md', 301)
    const violations = collectViolations(config, root)
    expect(violations).toHaveLength(3)
    expect(violations.filter((v) => v.level === 'warn').map((v) => v.path)).toEqual([
      'docs/warn1.md',
      'docs/warn2.md',
    ])
    const err = violations.find((v) => v.level === 'error')
    expect(err?.path).toBe('docs/err.md')
    expect(err?.lines).toBe(301)
    expect(err?.limit).toBe(300)
  })

  it('honours ignore globs', () => {
    write(root, 'docs/big.ignore.md', 500)
    write(root, 'docs/plans/big.md', 500)
    write(root, 'docs/real.md', 301)
    const violations = collectViolations(
      { ...config, ignores: ['**/*.ignore.md', 'docs/plans/**'] },
      root,
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]?.path).toBe('docs/real.md')
  })
})

describe('md kind exclusions (repo layout)', () => {
  let root: string
  const md = { kind: 'md', warn: 150, error: 300, globs: ['docs/**/*.md', 'README.md'] }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lint-size-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('excludes SKILL.md, kanban.md, ideas, plans', () => {
    write(root, 'docs/SKILL.md', 900)
    write(root, 'docs/kanban.md', 900)
    write(root, 'docs/ideas/raw.md', 900)
    write(root, 'docs/plans/p.md', 900)
    write(root, 'docs/guide.md', 301)
    const config = KINDS_MD(root)
    const violations = collectViolations(config, root)
    expect(violations.map((v) => v.path)).toEqual(['docs/guide.md'])
  })

  function KINDS_MD(_root: string): KindConfig {
    return {
      ...md,
      ignores: [
        '**/*.ignore.md',
        'docs/plans/**',
        'docs/superpowers/**',
        'docs/features/**',
        'docs/ideas/**',
        'docs/SKILL.md',
        'docs/kanban.md',
      ],
    }
  }
})

describe('ts kind boundaries', () => {
  let root: string
  const config: KindConfig = {
    kind: 'ts',
    warn: 300,
    error: 600,
    globs: ['packages/**/*.ts'],
    ignores: [],
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lint-size-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('300 lines is clean, 301 warns, 600 warns, 601 errors', () => {
    write(root, 'packages/a/src/ok.ts', 300)
    write(root, 'packages/a/src/warn1.ts', 301)
    write(root, 'packages/a/src/warn2.ts', 600)
    write(root, 'packages/a/src/err.ts', 601)
    const violations = collectViolations(config, root)
    expect(violations).toHaveLength(3)
    expect(violations.filter((v) => v.level === 'warn').map((v) => v.path)).toEqual([
      'packages/a/src/warn1.ts',
      'packages/a/src/warn2.ts',
    ])
    const err = violations.find((v) => v.level === 'error')
    expect(err?.path).toBe('packages/a/src/err.ts')
    expect(err?.lines).toBe(601)
    expect(err?.limit).toBe(600)
  })

  it('excludes .d.ts, generated and dist files', () => {
    const ts = KINDS.find((k) => k.kind === 'ts') as KindConfig
    write(root, 'packages/a/src/generated/big.ts', 900)
    write(root, 'packages/a/dist/big.ts', 900)
    write(root, 'packages/a/src/big.d.ts', 900)
    write(root, 'packages/a/src/real.ts', 601)
    expect(collectViolations(ts, root).map((v) => v.path)).toEqual(['packages/a/src/real.ts'])
  })

  it('excludes generated sample run and out output', () => {
    const ts = KINDS.find((k) => k.kind === 'ts') as KindConfig
    write(root, 'samples/s1/runs/generated.ts', 900)
    write(root, 'samples/s1/out/generated.ts', 900)
    write(root, 'samples/s1/scripts/real.ts', 601)
    expect(collectViolations(ts, root).map((v) => v.path)).toEqual(['samples/s1/scripts/real.ts'])
  })
})

describe('baseline ratchet', () => {
  it('grandfathers known errors, blocks new ones and reports stale entries', () => {
    const violations = [
      { path: 'packages/a.ts', lines: 700, level: 'error' as const, limit: 600 },
      { path: 'packages/b.ts', lines: 650, level: 'error' as const, limit: 600 },
      { path: 'packages/c.ts', lines: 350, level: 'warn' as const, limit: 300 },
    ]
    const parted = partitionViolations(violations, ['packages/a.ts', 'packages/gone.ts'])
    expect(parted.grandfathered.map((v) => v.path)).toEqual(['packages/a.ts'])
    expect(parted.errors.map((v) => v.path)).toEqual(['packages/b.ts'])
    expect(parted.warns.map((v) => v.path)).toEqual(['packages/c.ts'])
    expect(parted.stale).toEqual(['packages/gone.ts'])
  })

  it('does not grandfather warnings even when listed', () => {
    const parted = partitionViolations(
      [{ path: 'packages/c.ts', lines: 350, level: 'warn', limit: 300 }],
      ['packages/c.ts'],
    )
    expect(parted.grandfathered).toEqual([])
    expect(parted.warns).toHaveLength(1)
  })
})

describe('CLI', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lint-size-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('exit 0 with warnings only, exit 1 with errors', () => {
    write(root, 'docs/warn.md', 200)
    expect(run(['--kind', 'md'], root).code).toBe(0)
    write(root, 'docs/err.md', 400)
    const result = run(['--kind', 'md'], root)
    expect(result.code).toBe(1)
    expect(result.stdout).toContain('docs/err.md: 400 lines (error, limit 300)')
  })

  it('--json emits machine-readable violations', () => {
    write(root, 'docs/err.md', 400)
    const { stdout } = run(['--kind', 'md', '--json'], root)
    const parsed = JSON.parse(stdout) as { violations: { path: string; level: string }[] }
    expect(parsed.violations).toHaveLength(1)
    expect(parsed.violations[0]?.level).toBe('error')
  })

  it('rejects unknown --kind', () => {
    expect(run(['--kind', 'nope'], root).code).toBe(1)
  })

  it('--kind ts exits 1 for a 601-line file and 0 for 600', () => {
    write(root, 'packages/a/src/warn.ts', 600)
    expect(run(['--kind', 'ts'], root).code).toBe(0)
    write(root, 'packages/a/src/err.ts', 601)
    const result = run(['--kind', 'ts'], root)
    expect(result.code).toBe(1)
    expect(result.stdout).toContain('packages/a/src/err.ts: 601 lines (error, limit 600)')
  })

  it('grandfathers baseline entries and fails on new error files', () => {
    write(root, 'packages/a/src/old.ts', 700)
    writeFileSync(join(root, 'baseline.json'), JSON.stringify({ ts: ['packages/a/src/old.ts'] }))
    const known = run(['--kind', 'ts', '--baseline', 'baseline.json'], root)
    expect(known.code).toBe(0)
    expect(known.stdout).toContain('packages/a/src/old.ts: 700 lines (error (grandfathered), limit 600)')

    write(root, 'packages/a/src/new.ts', 700)
    const fresh = run(['--kind', 'ts', '--baseline', 'baseline.json'], root)
    expect(fresh.code).toBe(1)
    expect(fresh.stdout).toContain('packages/a/src/new.ts: 700 lines (error, limit 600)')
  })

  it('reports stale baseline entries', () => {
    write(root, 'packages/a/src/small.ts', 400)
    writeFileSync(join(root, 'baseline.json'), JSON.stringify({ ts: ['packages/a/src/small.ts'] }))
    const result = run(['--kind', 'ts', '--baseline', 'baseline.json'], root)
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('baseline entry is stale')
  })

  it('--json includes grandfathered and stale paths', () => {
    write(root, 'packages/a/src/old.ts', 700)
    writeFileSync(join(root, 'baseline.json'), JSON.stringify({ ts: ['packages/a/src/old.ts'] }))
    const { stdout } = run(['--kind', 'ts', '--json', '--baseline', 'baseline.json'], root)
    const parsed = JSON.parse(stdout) as { grandfathered: string[]; stale: string[] }
    expect(parsed.grandfathered).toEqual(['packages/a/src/old.ts'])
    expect(parsed.stale).toEqual([])
  })
})
