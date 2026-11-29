import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createGitSource, createGitTarget } from '../../src/engine/git-inplace.js'
import { Runner } from '../../src/engine/runner.js'
import { itemOf } from '../../src/exchange.js'
import type { GlobalContext, Pipeline } from '../../src/types.js'
import { registry } from '../../src/uri.js'
import { setupGitRepo } from './git-worktree-helpers.js'

// The `git` scheme is registered by @mt/waypoint at runtime; core tests register the
// dispatcher directly so the Runner resolves the in-place wrapper end to end.
registry.registerSource('git', createGitSource)
registry.registerTarget('git', createGitTarget)

registry.registerSource('inplace-runner-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    yield { id: 'ex-1', item: 'one', meta: {} }
    yield { id: 'ex-2', item: 'two', meta: {} }
  },
}))

registry.registerTarget('inplace-runner-out', (uri) => ({
  uri: uri.raw,
  async open() {},
  async write(env, ctx) {
    const base = resolve(ctx.run.global.project.root, uri.path)
    mkdirSync(base, { recursive: true })
    writeFileSync(join(base, `${env.id}.md`), String(itemOf(env)))
  },
  async close() {},
}))

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

// Each test spawns real `git` processes; under `pnpm test` parallelism they take
// hundreds of ms each, so the 5s test default and 10s hook default both trip on load
// alone. Nothing waits on a lock, so widen both bounds instead of retrying.
describe('Runner + git:// in-place target', { timeout: 90_000 }, () => {
  let repo: string

  // `setupGitRepo` is itself several git spawns on the same laden path.
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'mt-git-inplace-runner-'))
    setupGitRepo(repo)
  }, 90_000)

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  }, 90_000)

  it('does not double-commit: the wrapper commits its scope, the engine stands down', async () => {
    writeFileSync(join(repo, 'unrelated.txt'), 'work in progress')

    const targetUri = `git://?inner=${encodeURIComponent('inplace-runner-out://./out')}&commit=on-close`
    const pipeline: Pipeline = {
      id: 'runner-inplace',
      retry: defaultRetry,
      onError: 'fail-run',
      steps: [
        { type: 'source', config: { uri: 'inplace-runner-src://in' } },
        { type: 'target', config: { uri: targetUri } },
      ],
    }
    const context: GlobalContext = {
      project: { name: 'runner-inplace', root: repo },
      defaults: { retry: defaultRetry, onError: 'fail-run', concurrency: 1 },
      settings: {},
      env: {},
    }

    const runner = new Runner(pipeline, context)
    await runner.start()

    // Initial commit + exactly one wrapper commit — a second engine commit would sweep WIP.
    expect(git(repo, ['rev-list', '--count', 'HEAD']).trim()).toBe('2')
    const runId = runner.getRunId()
    expect(git(repo, ['log', '-1', '--pretty=%s']).trim()).toBe(
      `mt(runner-inplace): 2 envelopes [run ${runId}]`,
    )

    const committed = git(repo, ['show', '--name-only', '--pretty=format:', 'HEAD'])
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .sort()
    expect(committed).toEqual(['out/ex-1.md', 'out/ex-2.md'])
    expect(git(repo, ['status', '--porcelain'])).toContain('?? unrelated.txt')
    expect(existsSync(join(repo, '.mt', 'history.jsonl'))).toBe(false)
  })

  it('commits once when the target URI is an @alias to the in-place wrapper', async () => {
    writeFileSync(join(repo, 'unrelated.txt'), 'work in progress')

    const pipeline: Pipeline = {
      id: 'runner-inplace-alias',
      retry: defaultRetry,
      onError: 'fail-run',
      steps: [
        { type: 'source', config: { uri: 'inplace-runner-src://in' } },
        { type: 'target', config: { uri: '@runner-out' } },
      ],
    }
    const context: GlobalContext = {
      project: { name: 'runner-inplace-alias', root: repo },
      defaults: { retry: defaultRetry, onError: 'fail-run', concurrency: 1 },
      settings: {
        uris: {
          'runner-out': `git://?inner=${encodeURIComponent('inplace-runner-out://./aliased')}&commit=on-close`,
        },
      },
      env: {},
    }

    const runner = new Runner(pipeline, context)
    await runner.start()

    expect(git(repo, ['rev-list', '--count', 'HEAD']).trim()).toBe('2')
    const committed = git(repo, ['show', '--name-only', '--pretty=format:', 'HEAD'])
    expect(committed).toContain('aliased/ex-1.md')
    expect(committed).toContain('aliased/ex-2.md')
    expect(committed).not.toContain('unrelated.txt')
    // The engine's own commit check read the alias-expanded URI and stood down too.
    expect(readFileSync(join(repo, 'unrelated.txt'), 'utf8')).toBe('work in progress')
    expect(git(repo, ['status', '--porcelain'])).toContain('?? unrelated.txt')
  })

  it('applies the engine commit=on-close scope to an @alias target (alias expanded first)', async () => {
    writeFileSync(join(repo, 'unrelated.txt'), 'work in progress')

    const pipeline: Pipeline = {
      id: 'runner-alias-commit',
      retry: defaultRetry,
      onError: 'fail-run',
      steps: [
        { type: 'source', config: { uri: 'inplace-runner-src://in' } },
        { type: 'target', config: { uri: '@plain-out' } },
      ],
    }
    const context: GlobalContext = {
      project: { name: 'runner-alias-commit', root: repo },
      defaults: { retry: defaultRetry, onError: 'fail-run', concurrency: 1 },
      settings: {
        uris: { 'plain-out': 'inplace-runner-out://./plain?commit=on-close' },
      },
      env: {},
    }

    const runner = new Runner(pipeline, context)
    await runner.start()

    expect(git(repo, ['log', '-1', '--pretty=%s']).trim()).toBe(
      'mt: auto-commit after pipeline run',
    )
    const committed = git(repo, ['show', '--name-only', '--pretty=format:', 'HEAD'])
    expect(committed).toContain('plain/ex-1.md')
    expect(committed).not.toContain('unrelated.txt')
    expect(git(repo, ['status', '--porcelain'])).toContain('?? unrelated.txt')
  })
})
