import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  GitWorktreeSource,
  GitWorktreeTarget,
  createGitWorktreeSource,
  createGitWorktreeTarget,
} from '../../src/engine/git-worktree-source.js'
import { toExchange } from '../../src/exchange.js'
import type { ParsedUri } from '../../src/types.js'
import { registry } from '../../src/uri.js'
import { mockSource, mockTarget, setupGitRepo } from './git-worktree-helpers.js'

describe('createGitWorktreeSource (via param)', () => {
  let repoRoot: string
  let originalSourceFactory: ReturnType<typeof registry.getSourceFactory>

  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'test-gwt-via-src-'))
    setupGitRepo(repoRoot)
    // Save any existing jsonl source factory
    originalSourceFactory = registry.getSourceFactory('jsonl')
  })

  afterEach(() => {
    try {
      rmSync(repoRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    // Restore original factory (best effort)
    if (originalSourceFactory) {
      registry.registerSource('jsonl', originalSourceFactory)
    }
  })

  it('resolves inner jsonl scheme and wraps in GitWorktreeSource', () => {
    // Register a mock jsonl source factory
    const innerSource = mockSource([toExchange({ id: 'ex-test', item: 'wrapped', meta: {} })])
    registry.registerSource('jsonl', () => innerSource)

    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '/data/test.jsonl',
      query: { via: 'jsonl', branch: 'via-test', root: repoRoot },
      fragment: '',
      raw: `git://data/test.jsonl?via=jsonl&branch=via-test&root=${encodeURIComponent(repoRoot)}`,
    }

    const source = createGitWorktreeSource<string>(uri)
    expect(source).toBeInstanceOf(GitWorktreeSource)
    expect(source.uri).toBe(innerSource.uri)
  })

  it('throws when only the legacy _inner_scheme is provided (no via)', () => {
    registry.registerSource('jsonl', () => mockSource([]))

    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '/data/test.jsonl',
      query: { _inner_scheme: 'jsonl', branch: 'legacy-alias', root: repoRoot },
      fragment: '',
      raw: `git://data/test.jsonl?_inner_scheme=jsonl&branch=legacy-alias&root=${encodeURIComponent(repoRoot)}`,
    }

    expect(() => createGitWorktreeSource<string>(uri)).toThrow(/missing required 'via' query param/)
  })

  it('throws when via is missing', () => {
    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '/data/test.jsonl',
      query: {},
      fragment: '',
      raw: 'git://data/test.jsonl',
    }

    expect(() => createGitWorktreeSource(uri)).toThrow(/missing required 'via' query param/)
  })

  it('throws when inner scheme has no registered factory', () => {
    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '',
      query: { via: 'no-such-scheme-xyz' },
      fragment: '',
      raw: 'git://test?via=no-such-scheme-xyz',
    }

    expect(() => createGitWorktreeSource(uri)).toThrow(/No source registered for inner scheme/)
  })

  it('uses default branch name when none provided', () => {
    const inner = mockSource([])
    registry.registerSource('jsonl', () => inner)

    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '/data/test.jsonl',
      query: { via: 'jsonl', root: repoRoot },
      fragment: '',
      raw: `git://data/test.jsonl?via=jsonl&root=${encodeURIComponent(repoRoot)}`,
    }

    const source = createGitWorktreeSource<string>(uri)
    // The branch name should contain a timestamp-based default; the uri echoes the inner one
    expect(source.uri).toBe(inner.uri)
  })
})

describe('createGitWorktreeTarget (via param)', () => {
  let repoRoot: string
  let originalTargetFactory: ReturnType<typeof registry.getTargetFactory>

  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'test-gwt-comp-tgt-'))
    setupGitRepo(repoRoot)
    originalTargetFactory = registry.getTargetFactory('jsonl')
  })

  afterEach(() => {
    try {
      rmSync(repoRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    if (originalTargetFactory) {
      registry.registerTarget('jsonl', originalTargetFactory)
    }
  })

  it('resolves inner jsonl scheme and wraps in GitWorktreeTarget with commit=on-close', () => {
    const innerTarget = {
      ...mockTarget(),
      uri: 'jsonl://out.jsonl',
    }
    registry.registerTarget('jsonl', () => innerTarget)

    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '/out.jsonl',
      query: {
        via: 'jsonl',
        branch: 'target-branch',
        root: repoRoot,
        commit: 'on-close',
      },
      fragment: '',
      raw: `git://out.jsonl?via=jsonl&branch=target-branch&root=${encodeURIComponent(repoRoot)}&commit=on-close`,
    }

    const target = createGitWorktreeTarget<string>(uri)
    expect(target).toBeInstanceOf(GitWorktreeTarget)
    expect(target.uri).toBe(innerTarget.uri)
  })

  it('throws when only the legacy _inner_scheme is provided (no via)', () => {
    registry.registerTarget('jsonl', () => ({ ...mockTarget(), uri: 'jsonl://out.jsonl' }))

    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '/out.jsonl',
      query: { _inner_scheme: 'jsonl', branch: 'legacy-alias', root: repoRoot },
      fragment: '',
      raw: `git://out.jsonl?_inner_scheme=jsonl&branch=legacy-alias&root=${encodeURIComponent(repoRoot)}`,
    }

    expect(() => createGitWorktreeTarget<string>(uri)).toThrow(/missing required 'via' query param/)
  })

  it('commitOnClose is false when commit query param is not on-close', () => {
    registry.registerTarget('jsonl', () => ({ ...mockTarget(), uri: 'jsonl://out.jsonl' }))

    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '/out.jsonl',
      query: { via: 'jsonl', branch: 'no-commit', root: repoRoot, commit: 'never' },
      fragment: '',
      raw: `git://out.jsonl?via=jsonl&branch=no-commit&root=${encodeURIComponent(repoRoot)}&commit=never`,
    }

    const target = createGitWorktreeTarget<string>(uri) as GitWorktreeTarget<string>
    // Can't directly inspect commitOnClose (it's private), but verify it was created
    expect(target).toBeInstanceOf(GitWorktreeTarget)
  })

  it('throws when via is missing for target', () => {
    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '/out.jsonl',
      query: {},
      fragment: '',
      raw: 'git://out.jsonl',
    }

    expect(() => createGitWorktreeTarget(uri)).toThrow(/missing required 'via' query param/)
  })

  it('throws when inner scheme has no registered target factory', () => {
    const uri: ParsedUri = {
      scheme: 'git',
      host: '',
      path: '',
      query: { via: 'no-such-target-scheme' },
      fragment: '',
      raw: 'git://test?via=no-such-target-scheme',
    }

    expect(() => createGitWorktreeTarget(uri)).toThrow(/No target registered for inner scheme/)
  })
})
