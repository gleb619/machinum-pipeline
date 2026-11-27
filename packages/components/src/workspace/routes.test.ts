import { describe, expect, it } from 'vitest'
import {
  type ResolvedRoute,
  VIEW_TITLES,
  type WorkspaceState,
  parseHash,
  resolveRoute,
  scriptTab,
  tabFromId,
  tabToHash,
  viewTab,
} from './routes'

function ids(state: WorkspaceState): string[] {
  return state.tabs.map((tab) => tab.id)
}

function titles(state: WorkspaceState): string[] {
  return state.tabs.map((tab) => tab.title)
}

function resolved(input: Parameters<typeof resolveRoute>[0]): ResolvedRoute {
  return resolveRoute(input)
}

describe('hash routes', () => {
  it.each([
    ['#/info', 'view:info', 'Info'],
    ['#/pipelines', 'view:pipelines', 'Pipelines'],
    ['#/runs', 'view:runs', 'Runs'],
    ['#/scripts', 'view:scripts', 'Scripts'],
    ['#/router', 'view:router', 'Router'],
    ['#/workers', 'view:workers', 'Workers'],
    ['#/settings', 'view:settings', 'Settings'],
    ['#/p/pipelines/books.ts', 'pipeline:pipelines/books.ts', 'books.ts'],
    ['#/p/pipelines/normalization.ts', 'pipeline:pipelines/normalization.ts', 'normalization.ts'],
    ['#/p/books', 'pipeline:books', 'books.ts'],
    ['#/runs/8f3a', 'run:8f3a', 'run 8f3a'],
    ['#/tool-runs/tool-1234', 'tool:tool-1234', 'tool 1234'],
    ['#/file/chapters/intro.md', 'file:chapters/intro.md', 'intro.md'],
    ['#/file/.mt/runs/8f3a/logs/step.log', 'file:.mt/runs/8f3a/logs/step.log', 'step.log'],
  ])('round-trips %s', (hash, id, title) => {
    const tab = parseHash(hash)
    expect(tab).not.toBeNull()
    if (!tab) return
    expect(tab.id).toBe(id)
    expect(tab.title).toBe(title)
    expect(tabToHash(tab)).toBe(hash)
  })

  it('accepts the legacy single-segment %2F spelling and canonicalises it', () => {
    const legacy = parseHash('#/p/pipelines%2Fnormalization.ts')
    expect(legacy?.id).toBe('pipeline:pipelines/normalization.ts')
    expect(legacy && tabToHash(legacy)).toBe('#/p/pipelines/normalization.ts')

    // `%2F` still works in the middle of a multi-segment path.
    const mixed = parseHash('#/p/pipelines%2Fsub/books.ts')
    expect(mixed?.id).toBe('pipeline:pipelines/sub/books.ts')
    expect(mixed && tabToHash(mixed)).toBe('#/p/pipelines/sub/books.ts')
  })

  it('round-trips a literal slash path without escaping it', () => {
    const tab = parseHash('#/p/pipelines/normalization.ts')
    expect(tab?.id).toBe('pipeline:pipelines/normalization.ts')
    expect(tab && tabToHash(tab)).toBe('#/p/pipelines/normalization.ts')
  })

  it('rejects unknown fragments, malformed ids and broken escapes', () => {
    expect(parseHash('')).toBeNull()
    expect(parseHash('#')).toBeNull()
    expect(parseHash('#/nope')).toBeNull()
    expect(parseHash('#/runs/8f3a/extra')).toBeNull()
    expect(parseHash('#/p/%E0%A4%A')).toBeNull()
    expect(tabFromId('bogus')).toBeNull()
    expect(tabFromId('view:bogus')).toBeNull()
    expect(tabFromId('pipeline:')).toBeNull()
    expect(tabFromId('run:')).toBeNull()
    expect(tabFromId('tool:')).toBeNull()
    expect(tabFromId('script:')).toBeNull()
  })
})

describe('scripts route', () => {
  it('opens the rail view tab and sits right after runs', () => {
    expect(viewTab('scripts')).toEqual({ id: 'view:scripts', kind: 'view', title: 'Scripts' })
    const names = Object.keys(VIEW_TITLES)
    expect(names.indexOf('scripts')).toBe(names.indexOf('runs') + 1)
  })

  it('rebuilds a script tab from its persisted id with a short title', () => {
    expect(tabFromId('script:abc123')).toEqual({
      id: 'script:abc123',
      kind: 'doc',
      title: 'script abc123',
    })
  })

  it('uses the script name in the title when given', () => {
    expect(scriptTab('abc123', 'runner')).toEqual({
      id: 'script:abc123',
      kind: 'doc',
      title: 'script runner',
    })
  })

  it('returns null for an unknown script id', () => {
    expect(tabFromId('script:')).toBeNull()
    expect(tabFromId('scriptless:abc123')).toBeNull()
  })
})

describe('resolveRoute precedence: URL > restore > default', () => {
  it('keeps file tabs even when every known collection is empty', () => {
    const result = resolved({
      hash: '',
      restored: {
        tabs: ['view:pipelines', 'file:chapters/intro.md'],
        activeId: 'file:chapters/intro.md',
      },
      known: { pipelines: [], runs: [] },
    })

    expect(ids(result.state)).toEqual(['view:pipelines', 'file:chapters/intro.md'])
    expect(result.state.activeId).toBe('file:chapters/intro.md')
  })

  it('acceptance #8: restore drops a stale pipeline id and keeps the other tabs intact', () => {
    const result = resolved({
      hash: '',
      restored: {
        tabs: ['view:pipelines', 'pipeline:gone', 'run:r1'],
        activeId: 'pipeline:gone',
      },
      known: { pipelines: ['books'], runs: ['r1'] },
    })

    expect(ids(result.state)).toEqual(['view:pipelines', 'run:r1'])
    expect(titles(result.state)).toEqual(['Pipelines', 'run r1'])
    expect(result.state.activeId).toBe('view:pipelines')
    expect(result.rewrite).toBe(true)
  })

  it('keeps a restored active tab when it survives the known-id filter', () => {
    const result = resolved({
      hash: '',
      restored: { tabs: ['view:pipelines', 'run:r1'], activeId: 'run:r1' },
      known: { runs: ['r1'] },
    })

    expect(ids(result.state)).toEqual(['view:pipelines', 'run:r1'])
    expect(result.state.activeId).toBe('run:r1')
  })

  it('URL wins over a stale restore: the deep-linked tab becomes active without duplication', () => {
    const result = resolved({
      hash: '#/runs',
      restored: { tabs: ['view:pipelines', 'view:router'], activeId: 'view:router' },
    })

    expect(ids(result.state)).toEqual(['view:pipelines', 'view:router', 'view:runs'])
    expect(result.state.activeId).toBe('view:runs')
    expect(result.hash).toBe('#/runs')
    expect(result.rewrite).toBe(false)
  })

  it('URL focus does not append a second copy of an already-open tab', () => {
    const result = resolved({
      hash: '#/runs',
      restored: { tabs: ['view:pipelines', 'view:runs'], activeId: 'view:pipelines' },
    })

    expect(ids(result.state)).toEqual(['view:pipelines', 'view:runs'])
    expect(result.state.activeId).toBe('view:runs')
  })

  it('rewrites the legacy %2F spelling to the canonical literal-slash fragment', () => {
    const result = resolved({ hash: '#/p/pipelines%2Fnormalization.ts', restored: null })

    expect(result.state.activeId).toBe('pipeline:pipelines/normalization.ts')
    expect(result.hash).toBe('#/p/pipelines/normalization.ts')
    expect(result.rewrite).toBe(true)
  })

  it('does not rewrite a fragment that is already canonical', () => {
    const result = resolved({ hash: '#/p/pipelines/normalization.ts', restored: null })

    expect(result.state.activeId).toBe('pipeline:pipelines/normalization.ts')
    expect(result.hash).toBe('#/p/pipelines/normalization.ts')
    expect(result.rewrite).toBe(false)
  })

  it('a deep link on a cold load works without sidebar state or a restore payload', () => {
    const result = resolved({ hash: '#/p/books', restored: null })

    expect(ids(result.state)).toEqual(['pipeline:books'])
    expect(result.state.activeId).toBe('pipeline:books')
    expect(result.state.tabs[0]?.preview).toBeUndefined()
  })

  it('falls back to #/pipelines when #/p/gone cannot be resolved', () => {
    const result = resolved({ hash: '#/p/gone', known: { pipelines: ['books'] } })

    expect(ids(result.state)).toEqual(['view:pipelines'])
    expect(result.state.activeId).toBe('view:pipelines')
    expect(result.hash).toBe('#/pipelines')
    expect(result.rewrite).toBe(true)
  })

  it('falls back to #/pipelines when a run was pruned', () => {
    const result = resolved({ hash: '#/runs/gone', known: { runs: [] } })

    expect(ids(result.state)).toEqual(['view:pipelines'])
    expect(result.hash).toBe('#/pipelines')
    expect(result.rewrite).toBe(true)
  })

  it('defaults to view:pipelines when there is neither a URL nor a restore', () => {
    const result = resolved({ hash: '#' })

    expect(ids(result.state)).toEqual(['view:pipelines'])
    expect(result.state.activeId).toBe('view:pipelines')
    expect(result.hash).toBe('#/pipelines')
    expect(result.rewrite).toBe(true)
  })

  it('treats an unknown fragment as absent and restores the workspace', () => {
    const result = resolved({
      hash: '#/nope',
      restored: { tabs: ['view:pipelines', 'view:workers'], activeId: 'view:workers' },
    })

    expect(ids(result.state)).toEqual(['view:pipelines', 'view:workers'])
    expect(result.state.activeId).toBe('view:workers')
    expect(result.hash).toBe('#/workers')
    expect(result.rewrite).toBe(true)
  })
})
