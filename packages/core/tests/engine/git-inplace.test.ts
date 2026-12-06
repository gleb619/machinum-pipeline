import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GitInplaceSource,
  GitInplaceTarget,
  createGitInplaceSource,
  createGitInplaceTarget,
  createGitSource,
  createGitTarget,
  isInplaceGitUri,
} from '../../src/engine/git-inplace.js'
import { GitWorktreeSource, GitWorktreeTarget } from '../../src/engine/git-worktree-source.js'
import { createExchange, itemOf, toExchange } from '../../src/exchange.js'
import type {
  Exchange,
  ParsedUri,
  Settings,
  Source,
  Target,
  TargetContext,
} from '../../src/types.js'
import { registry } from '../../src/uri.js'
import { setupGitRepo } from './git-worktree-helpers.js'

interface FileItem {
  rel: string
  body: string
}

/** Register a target scheme that writes `{ rel, body }` items under `<projectRoot>/<uri.path>`. */
function registerFileTarget(scheme: string): void {
  registry.registerTarget(scheme, (uri) => ({
    uri: uri.raw,
    async open() {},
    async write(env: Exchange<unknown>, ctx: TargetContext) {
      const base = resolve(ctx.run.global.project.root, uri.path || uri.host)
      const item = itemOf(env) as FileItem
      const dest = join(base, item.rel)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, item.body)
    },
    async close() {},
  }))
}

registry.registerSource('inplace-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    yield { item: 'a', meta: {} }
    yield { item: 'b', meta: {} }
  },
  async *resume() {
    yield { item: 'a', meta: {} }
  },
}))

registerFileTarget('inplace-out')

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}

function makeContext(
  projectRoot: string,
  options: {
    runId?: string
    pipelineId?: string
    settings?: Settings
    logger?: ReturnType<typeof makeLogger>
  } = {},
): TargetContext {
  return {
    run: {
      runId: options.runId ?? 'run-1',
      pipelineId: options.pipelineId ?? 'pipe-1',
      startedAt: new Date().toISOString(),
      global: {
        project: { name: 'inplace-test', root: projectRoot },
        defaults: { retry: defaultRetry, onError: 'fail-run', concurrency: 1 },
        settings: options.settings ?? {},
        env: {},
      },
      checkpoint: { stepId: 'target-1', depth: 0, path: [] },
      logger: options.logger ?? makeLogger(),
      artifactsDir: join(projectRoot, '.mt', 'runs', 'run-1', 'artifacts'),
    },
  }
}

function envelope(id: string, item: FileItem, commitMessage?: string): Exchange<FileItem> {
  return createExchange(item, {
    id,
    meta: commitMessage === undefined ? {} : { commitMessage },
  })
}

/** Parse `git://?inner=<inner>[&extra]` — the form `applyTemplate` produces. */
function inplaceUri(inner: string, extra = ''): ParsedUri {
  const suffix = extra ? `&${extra}` : ''
  return registry.parse(`git://?inner=${encodeURIComponent(inner)}${suffix}`)
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

function headSubject(cwd: string): string {
  return git(cwd, ['log', '-1', '--pretty=%s']).trim()
}

function committedFiles(cwd: string): string[] {
  return git(cwd, ['show', '--name-only', '--pretty=format:', 'HEAD'])
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

describe('createGitInplaceSource / createGitInplaceTarget — dispatch', { timeout: 20_000 }, () => {
  it('dispatches an inner URI to in-place wrappers', () => {
    expect(createGitSource(inplaceUri('inplace-src://in'))).toBeInstanceOf(GitInplaceSource)
    expect(createGitTarget(inplaceUri('inplace-out://./out'))).toBeInstanceOf(GitInplaceTarget)
  })

  it('keeps via URIs on the worktree wrappers', () => {
    const source = registry.parse('git://./x?via=inplace-src')
    expect(createGitSource(source)).toBeInstanceOf(GitWorktreeSource)
    const target = registry.parse('git://./out?via=inplace-out&commit=on-close')
    expect(createGitTarget(target)).toBeInstanceOf(GitWorktreeTarget)
  })

  it('rejects a git:// URI with neither via nor inner', () => {
    const uri = registry.parse('git://./x.jsonl')
    expect(() => createGitSource(uri)).toThrow(/'via' query param/)
    expect(() => createGitSource(uri)).toThrow(/'inner' query param/)
    expect(() => createGitTarget(uri)).toThrow(/'via' query param/)
  })

  it('isInplaceGitUri only accepts inner without via', () => {
    expect(isInplaceGitUri(inplaceUri('inplace-out://./out'))).toBe(true)
    expect(isInplaceGitUri(registry.parse('git://./out?via=jsonl&inner=x'))).toBe(false)
    expect(isInplaceGitUri(registry.parse('git://./out?via=jsonl'))).toBe(false)
  })
})

describe('GitInplaceSource', { timeout: 60_000 }, () => {
  it('delegates lifestyle, start and resume to the inner source', async () => {
    const source = createGitInplaceSource<string>(inplaceUri('inplace-src://in'))
    expect(source).toBeInstanceOf(GitInplaceSource)
    expect(source.lifestyle).toBe('resumable')
    expect(typeof source.resume).toBe('function')

    const ctx = { run: makeContext(tmpdir()).run }
    const started: unknown[] = []
    for await (const env of source.start(ctx)) started.push(itemOf(toExchange(env)))
    expect(started).toEqual(['a', 'b'])

    const resumed: unknown[] = []
    if (source.resume) {
      for await (const env of source.resume(ctx, 0)) resumed.push(itemOf(toExchange(env)))
    }
    expect(resumed).toEqual(['a'])
  })

  it('omits resume() when the inner source is not resumable', () => {
    const inner: Source<string> = {
      uri: 'inplace-nonresumable://in',
      lifestyle: 'long-lived',
      async *start() {
        yield { item: 'x', meta: {} }
      },
    }
    registry.registerSource('inplace-nonresumable', () => inner)
    const source = createGitInplaceSource<string>(inplaceUri('inplace-nonresumable://in'))
    expect(source.lifestyle).toBe('long-lived')
    expect(source.resume).toBeUndefined()
  })
})

describe('GitInplaceTarget — scoped commit', { timeout: 60_000 }, () => {
  let repo: string

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'mt-git-inplace-'))
    setupGitRepo(repo)
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  it('commits only the target root, with a generated message, leaving WIP and staged files out', async () => {
    writeFileSync(join(repo, 'unrelated.txt'), 'wip')
    writeFileSync(join(repo, 'initial.txt'), 'edited tracked file')
    writeFileSync(join(repo, 'staged.txt'), 'pre-staged')
    git(repo, ['add', 'staged.txt'])

    const target = createGitInplaceTarget<FileItem>(
      inplaceUri('inplace-out://./out', 'commit=on-close'),
    )
    const ctx = makeContext(repo, { runId: 'run-42', pipelineId: 'pipe-7' })

    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'a.md', body: 'A' }), ctx)
    await target.write(envelope('ex-2', { rel: 'nested/b.md', body: 'B' }), ctx)
    await target.close(ctx)

    expect(headSubject(repo)).toBe('mt(pipe-7): 2 envelopes [run run-42]')
    expect(committedFiles(repo).sort()).toEqual(['out/a.md', 'out/nested/b.md'])

    const status = git(repo, ['status', '--porcelain'])
    expect(status).toContain('A  staged.txt')
    expect(status).toContain(' M initial.txt')
    expect(status).toContain('?? unrelated.txt')
  })

  it('prefers the last envelope meta.commitMessage over ?message= and the generated message', async () => {
    const target = createGitInplaceTarget<FileItem>(
      inplaceUri('inplace-out://./out', 'commit=on-close&message=from-query'),
    )
    const ctx = makeContext(repo)

    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'a.md', body: 'A' }, 'from-envelope'), ctx)
    await target.write(envelope('ex-2', { rel: 'b.md', body: 'B' }, 'last-envelope-wins'), ctx)
    await target.close(ctx)

    expect(headSubject(repo)).toBe('last-envelope-wins')
  })

  it('falls back to ?message= when no envelope carries one', async () => {
    const target = createGitInplaceTarget<FileItem>(
      inplaceUri('inplace-out://./out', 'commit=on-close&message=from-query'),
    )
    const ctx = makeContext(repo)

    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'a.md', body: 'A' }), ctx)
    await target.close(ctx)

    expect(headSubject(repo)).toBe('from-query')
  })

  it('does not commit when commit=on-close is absent', async () => {
    const target = createGitInplaceTarget<FileItem>(inplaceUri('inplace-out://./out'))
    const ctx = makeContext(repo)

    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'a.md', body: 'A' }), ctx)
    await target.close(ctx)

    expect(git(repo, ['rev-list', '--count', 'HEAD']).trim()).toBe('1')
    expect(git(repo, ['status', '--porcelain'])).toContain('?? out/')
  })

  it('commits the project subdirectory of a monorepo with a repo-relative pathspec', async () => {
    const projectRoot = join(repo, 'samples', 'sample2-practical')
    mkdirSync(projectRoot, { recursive: true })

    const target = createGitInplaceTarget<FileItem>(
      inplaceUri('inplace-out://./chapters', 'commit=on-close'),
    )
    const ctx = makeContext(projectRoot, { runId: 'mono', pipelineId: 'translate' })

    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'en/one.md', body: 'one' }), ctx)
    await target.write(envelope('ex-2', { rel: 'ru/two.md', body: 'two' }), ctx)
    await target.close(ctx)

    expect(committedFiles(repo).sort()).toEqual([
      'samples/sample2-practical/chapters/en/one.md',
      'samples/sample2-practical/chapters/ru/two.md',
    ])
    expect(git(repo, ['log', '--oneline', '--', 'samples/sample2-practical/chapters'])).toContain(
      'mt(translate): 2 envelopes [run mono]',
    )
  })

  it('commits a whole directory root including its subdirectories', async () => {
    const target = createGitInplaceTarget<FileItem>(
      inplaceUri('inplace-out://./chapters', 'commit=on-close'),
    )
    const ctx = makeContext(repo)

    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'schema/quality.json', body: '{}' }), ctx)
    await target.write(envelope('ex-2', { rel: 'en/first.md', body: 'first' }), ctx)
    await target.close(ctx)

    expect(committedFiles(repo).sort()).toEqual([
      'chapters/en/first.md',
      'chapters/schema/quality.json',
    ])
  })

  it('warns and keeps the current branch when ?branch= names another one', async () => {
    const target = createGitInplaceTarget<FileItem>(
      inplaceUri('inplace-out://./out', 'commit=on-close&branch=release'),
    )
    const logger = makeLogger()
    const ctx = makeContext(repo, { logger })

    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'a.md', body: 'A' }), ctx)
    await target.close(ctx)

    expect(headSubject(repo)).toBe('mt(pipe-1): 1 envelopes [run run-1]')
    expect(git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()).toBe('main')
    const warned = logger.warn.mock.calls.some((call) =>
      String(call[0]).includes('?branch=release'),
    )
    expect(warned).toBe(true)
  })

  it('journals the run when the project is outside any git repository', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'mt-git-inplace-nogit-'))
    try {
      const target = createGitInplaceTarget<FileItem>(
        inplaceUri('inplace-out://./out', 'commit=on-close'),
      )
      const ctx = makeContext(plain, { runId: 'run-nogit', pipelineId: 'pipe-nogit' })

      await target.open(ctx)
      await target.write(envelope('ex-1', { rel: 'a.md', body: 'A' }), ctx)
      await target.write(envelope('ex-2', { rel: 'b.md', body: 'B' }), ctx)
      await target.close(ctx)

      const historyPath = join(plain, '.mt', 'history.jsonl')
      expect(existsSync(historyPath)).toBe(true)
      const rows = readFileSync(historyPath, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        runId: 'run-nogit',
        pipelineId: 'pipe-nogit',
        target: 'inplace-out://./out',
        count: 2,
        message: 'mt(pipe-nogit): 2 envelopes [run run-nogit]',
      })
      expect(typeof rows[0]?.ts).toBe('string')
      expect(Number.isNaN(Date.parse(String(rows[0]?.ts)))).toBe(false)
    } finally {
      rmSync(plain, { recursive: true, force: true })
    }
  })

  it('throws at open() with the cause when onNoGit=fail', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'mt-git-inplace-fail-'))
    try {
      const target = createGitInplaceTarget<FileItem>(
        inplaceUri('inplace-out://./out', 'commit=on-close&onNoGit=fail'),
      )
      const ctx = makeContext(plain)

      await expect(target.open(ctx)).rejects.toThrow(/not inside a git repository/)
    } finally {
      rmSync(plain, { recursive: true, force: true })
    }
  })

  it('warns and journals when the output root is gitignored (git add fails)', async () => {
    writeFileSync(join(repo, '.gitignore'), 'ignored/\n')
    git(repo, ['add', '.gitignore'])
    git(repo, ['commit', '-m', 'chore: ignore'])

    const target = createGitInplaceTarget<FileItem>(
      inplaceUri('inplace-out://./ignored', 'commit=on-close'),
    )
    const ctx = makeContext(repo, { runId: 'run-ignored', pipelineId: 'pipe-ignored' })

    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'a.md', body: 'A' }), ctx)
    await target.close(ctx)

    // The commit did not happen, but the run stayed green and the history row exists.
    expect(headSubject(repo)).toBe('chore: ignore')
    const historyPath = join(repo, '.mt', 'history.jsonl')
    expect(existsSync(historyPath)).toBe(true)
    expect(readFileSync(historyPath, 'utf8')).toContain('"runId":"run-ignored"')
  })
})

describe('GitInplaceTarget — alias inner', { timeout: 60_000 }, () => {
  let repo: string

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'mt-git-inplace-alias-'))
    setupGitRepo(repo)
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  it('resolves a code-registered @alias for the inner endpoint', async () => {
    registry.registerTarget('inplace-alias-out', (uri) => ({
      uri: uri.raw,
      async open() {},
      async write(env: Exchange<unknown>, ctx: TargetContext) {
        const base = resolve(ctx.run.global.project.root, uri.path)
        mkdirSync(base, { recursive: true })
        writeFileSync(join(base, 'a.md'), (itemOf(env) as FileItem).body)
      },
      async close() {},
    }))
    registry.registerUriAlias('inplace-alias', 'inplace-alias-out://./aliased')

    const target = createGitInplaceTarget<FileItem>(
      registry.parse('git://?inner=%40inplace-alias&commit=on-close'),
    )
    expect(target).toBeInstanceOf(GitInplaceTarget)

    const ctx = makeContext(repo)
    await target.open(ctx)
    await target.write(envelope('ex-1', { rel: 'a.md', body: 'A' }), ctx)
    await target.close(ctx)

    expect(committedFiles(repo)).toContain('aliased/a.md')
  })

  it('expands an mt.json alias stored in inner before resolving', () => {
    const settings: Settings = { uris: { 'mt-out': 'inplace-out://./mtout' } }
    const expanded = registry.expandAliases('git://?commit=on-close&inner=%40mt-out', settings)
    expect(expanded).toBe(
      `git://?commit=on-close&inner=${encodeURIComponent('inplace-out://./mtout')}`,
    )

    const target = createGitInplaceTarget<FileItem>(registry.parse(expanded))
    expect(target).toBeInstanceOf(GitInplaceTarget)
    expect(target.uri).toBe('inplace-out://./mtout')
  })
})
