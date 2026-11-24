import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi } from 'vitest'
import type {
  Envelope,
  Lifecycle,
  Source,
  SourceContext,
  Target,
  TargetContext,
} from '../../src/types.js'

export function setupGitRepo(dir: string): void {
  execSync('git init', { cwd: dir })
  execSync('git config user.email "test@test.com"', { cwd: dir })
  execSync('git config user.name "Test User"', { cwd: dir })
  writeFileSync(join(dir, 'initial.txt'), 'initial')
  execSync('git add initial.txt', { cwd: dir })
  execSync('git commit -m "initial commit"', { cwd: dir })
  try {
    // Force branch name to 'main' for test consistency
    execSync('git checkout -b main', { cwd: dir })
  } catch {
    // If it fails (e.g. already on main), try renaming
    try {
      execSync('git branch -m main', { cwd: dir })
    } catch {
      // ignore
    }
  }
}

export function makeSourceContext(): SourceContext {
  return {
    run: {
      runId: 'test-run',
      pipelineId: 'test-pipeline',
      startedAt: new Date().toISOString(),
      global: {
        project: { name: 'test', root: '/tmp' },
        defaults: {
          retry: { max: 3, backoffMs: 100, strategy: 'fixed' },
          onError: 'fail-run',
          concurrency: 1,
        },
        settings: {},
        env: {},
      },
      checkpoint: { stepId: 's1', depth: 0, path: [] },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      artifactsDir: '/tmp/.mt/runs/test-run/artifacts',
    },
  }
}

export function makeTargetContext(): TargetContext {
  return {
    run: {
      runId: 'test-run',
      pipelineId: 'test-pipeline',
      startedAt: new Date().toISOString(),
      global: {
        project: { name: 'test', root: '/tmp' },
        defaults: {
          retry: { max: 3, backoffMs: 100, strategy: 'fixed' },
          onError: 'fail-run',
          concurrency: 1,
        },
        settings: {},
        env: {},
      },
      checkpoint: { stepId: 's1', depth: 0, path: [] },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      artifactsDir: '/tmp/.mt/runs/test-run/artifacts',
    },
  }
}

/** Create a mock inner Source that yields a canned set of envelopes. */
export function mockSource<T>(
  envelopes: Envelope<T>[],
  lifestyle: Lifecycle = 'long-lived',
): Source<T> {
  return {
    uri: 'mock://source',
    lifestyle,
    async *start(_ctx: SourceContext): AsyncIterable<Envelope<T>> {
      for (const env of envelopes) yield env
    },
    async *resume(_ctx: SourceContext, _cursor: unknown): AsyncIterable<Envelope<T>> {
      for (const env of envelopes) yield env
    },
  }
}

/** Create a mock inner Target that records writes. */
export function mockTarget<T>(): Target<T> & {
  written: Envelope<T>[]
  opened: boolean
  closed: boolean
} {
  const t = {
    uri: 'mock://target',
    written: [] as Envelope<T>[],
    opened: false,
    closed: false,
    async open(_ctx: TargetContext): Promise<void> {
      t.opened = true
    },
    async write(env: Envelope<T>, _ctx: TargetContext): Promise<void> {
      t.written.push(env)
    },
    async close(_ctx: TargetContext): Promise<void> {
      t.closed = true
    },
  }
  return t
}
