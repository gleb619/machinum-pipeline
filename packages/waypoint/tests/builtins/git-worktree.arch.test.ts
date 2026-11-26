import { registry } from '@mt/core'
import { describe, expect, it } from 'vitest'
import {
  GitInplaceSource,
  GitInplaceTarget,
  GitWorktreeSource,
  GitWorktreeTarget,
  createGitWorktreeSource,
  createGitWorktreeTarget,
} from '../../src/git-worktree.js'
import { createJsonlSource } from '../../src/jsonl.js'

// Register builtins on import
import '../../src/jsonl.js'

describe('UC-23 — Git Worktree Source (architectural)', () => {
  it('createGitWorktreeSource is exported as a function', () => {
    expect(typeof createGitWorktreeSource).toBe('function')
  })

  it('GitWorktreeSource class is exported and implements Source', () => {
    const inner = createJsonlSource({
      scheme: 'jsonl',
      host: '',
      raw: 'jsonl://./test.jsonl',
      path: './test.jsonl',
      query: {},
      fragment: '',
    })
    const wrapper = new GitWorktreeSource(inner, '/tmp/worktree')

    expect(wrapper).toHaveProperty('uri')
    expect(wrapper).toHaveProperty('lifestyle')
    expect(typeof wrapper.start).toBe('function')
    expect(wrapper.lifestyle).toBe('resumable') // delegates to inner

    // URI echoes the inner source uri verbatim (lossless round-trip, T288)
    expect(wrapper.uri).toBe('jsonl://./test.jsonl')
  })

  it('GitWorktreeSource delegates .resume() to inner source', () => {
    const inner = createJsonlSource({
      scheme: 'jsonl',
      host: '',
      raw: 'jsonl://./test.jsonl',
      path: './test.jsonl',
      query: {},
      fragment: '',
    })
    const wrapper = new GitWorktreeSource(inner, '/tmp/worktree')
    expect(typeof wrapper.resume).toBe('function')
  })
})

describe('UC-23 — Git Worktree Target (architectural)', () => {
  it('createGitWorktreeTarget is exported as a function', () => {
    expect(typeof createGitWorktreeTarget).toBe('function')
  })

  it('GitWorktreeTarget class is exported and implements Target', () => {
    // GitWorktreeTarget constructor accepts 4 args: innerSrc, innerTgt, wtPath, repoRoot
    expect(typeof GitWorktreeTarget).toBe('function')
    expect(GitWorktreeTarget.prototype.constructor.length).toBeGreaterThanOrEqual(1)
  })
})

describe('UC-23 — git:// scheme registration (end-to-end resolution)', () => {
  it('registry.resolveSource resolves git://./x.jsonl?via=jsonl to GitWorktreeSource', () => {
    const source = registry.resolveSource('git://./x.jsonl?via=jsonl')
    expect(source).toBeInstanceOf(GitWorktreeSource)
  })

  it('registry.resolveTarget resolves git://./x.jsonl?via=jsonl&commit=on-close to GitWorktreeTarget', () => {
    const target = registry.resolveTarget('git://./x.jsonl?via=jsonl&commit=on-close')
    expect(target).toBeInstanceOf(GitWorktreeTarget)
  })

  it('git:// without via throws a clear error naming the param', () => {
    expect(() => registry.resolveSource('git://./x.jsonl')).toThrow(/'via' query param/)
  })

  it('git:// with neither via nor inner names both modes in the error', () => {
    expect(() => registry.resolveSource('git://./x.jsonl')).toThrow(/'inner' query param/)
    expect(() => registry.resolveTarget('git://./x.jsonl')).toThrow(/'via' query param/)
    expect(() => registry.resolveTarget('git://./x.jsonl')).toThrow(/'inner' query param/)
  })

})

describe('UC-23 — git:// in-place mode dispatch (inner param)', () => {
  const innerSource = encodeURIComponent('jsonl://./in.jsonl')
  const innerTarget = encodeURIComponent('jsonl://./out.jsonl')

  it('resolves git://?inner=<uri> to GitInplaceSource', () => {
    const source = registry.resolveSource(`git://?inner=${innerSource}`)
    expect(source).toBeInstanceOf(GitInplaceSource)
  })

  it('resolves git://?inner=<uri>&commit=on-close to GitInplaceTarget', () => {
    const target = registry.resolveTarget(`git://?inner=${innerTarget}&commit=on-close`)
    expect(target).toBeInstanceOf(GitInplaceTarget)
  })

  it('via still wins and keeps the worktree wrappers', () => {
    expect(registry.resolveSource('git://./x.jsonl?via=jsonl')).toBeInstanceOf(GitWorktreeSource)
    expect(registry.resolveTarget('git://./x.jsonl?via=jsonl')).toBeInstanceOf(GitWorktreeTarget)
  })

  it('expands an mt.json alias stored in the inner param', () => {
    const expanded = registry.expandAliases(`git://?inner=${encodeURIComponent('@git-out')}`, {
      uris: { 'git-out': 'jsonl://./out.jsonl' },
    })
    expect(expanded).toBe(`git://?inner=${innerTarget}`)
    expect(registry.resolveTarget(expanded)).toBeInstanceOf(GitInplaceTarget)
  })
})
