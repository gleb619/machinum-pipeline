import { describe, expect, it } from 'vitest'
import { scopeOf, stagedScopeViolations } from './commit-scope'

describe('scopeOf', () => {
  it('groups package and sample paths by their owning unit', () => {
    expect(scopeOf('packages/core/src/index.ts')).toBe('packages/core')
    expect(scopeOf('packages/components/src/GraphPane.vue')).toBe('packages/components')
    expect(scopeOf('samples/sample1-tutorial/pipeline.ts')).toBe('samples/sample1-tutorial')
  })

  it('uses the first segment for docs and other trees', () => {
    expect(scopeOf('docs/kanban.md')).toBe('docs')
    expect(scopeOf('docs/plans/t410.md')).toBe('docs')
    expect(scopeOf('scripts/commit-scope.ts')).toBe('scripts')
    expect(scopeOf('.github/workflows/ci.yml')).toBe('.github')
  })

  it('treats a root-level file as the root scope', () => {
    expect(scopeOf('package.json')).toBe('root')
    expect(scopeOf('README.md')).toBe('root')
  })
})

describe('stagedScopeViolations', () => {
  it('passes when every staged file stays inside one declared scope', () => {
    expect(
      stagedScopeViolations(
        ['packages/core/src/a.ts', 'packages/core/src/b.ts', 'packages/core/package.json'],
        ['packages/core'],
      ),
    ).toEqual([])
  })

  it('covers the children of a declared scope', () => {
    expect(
      stagedScopeViolations(['packages/components/src/GraphPane.vue'], ['packages/components']),
    ).toEqual([])
  })

  it('reports files that leak into a second scope', () => {
    expect(
      stagedScopeViolations(['docs/kanban.md', 'packages/components/src/GraphPane.vue'], ['docs']),
    ).toEqual(['packages/components/src/GraphPane.vue'])
  })

  it('reports a root file staged against a docs-only declaration', () => {
    expect(stagedScopeViolations(['docs/kanban.md', 'package.json'], ['docs'])).toEqual([
      'package.json',
    ])
  })

  it('accepts a parent scope declaration', () => {
    expect(
      stagedScopeViolations(['packages/core/src/a.ts', 'packages/cli/src/b.ts'], ['packages']),
    ).toEqual([])
  })

  it('enforces nothing when no scope is declared', () => {
    expect(stagedScopeViolations(['docs/kanban.md', 'package.json'], [])).toEqual([])
  })
})
