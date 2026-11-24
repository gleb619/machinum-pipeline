import { describe, expect, it } from 'vitest'
import {
  WORKSPACE_STORAGE_KEY,
  type WorkspaceStorage,
  loadWorkspace,
  saveWorkspace,
} from './persist'
import { type TabRef, type WorkspaceState, resolveRoute, tabFromId } from './routes'
import { useWorkspace } from './store'

function tab(id: string): TabRef {
  const ref = tabFromId(id)
  if (!ref) throw new Error(`unknown tab id in test: ${id}`)
  return ref
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  const storage: WorkspaceStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
  return { storage, data }
}

const DEFAULT = { tabs: ['view:pipelines'], activeId: 'view:pipelines' }

describe('mt-workspace persistence', () => {
  it('acceptance #10: reload restores the same tab ids, active tab and re-resolved titles', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('pipeline:pipelines/books.ts'))
    workspace.openTab(tab('run:8f3a'))
    const { storage } = memoryStorage()

    saveWorkspace(workspace.getState(), storage)
    const restored = loadWorkspace(storage)
    // A real reload also carries the active tab's fragment; the URL must merge, not reset.
    const result = resolveRoute({ hash: '#/runs/8f3a', restored })

    expect(result.state.tabs.map((entry) => entry.id)).toEqual([
      'view:pipelines',
      'pipeline:pipelines/books.ts',
      'run:8f3a',
    ])
    expect(result.state.activeId).toBe('run:8f3a')
    expect(result.state.tabs.map((entry) => entry.title)).toEqual([
      'Pipelines',
      'books.ts',
      'run 8f3a',
    ])
  })

  it('stores ids only, never titles or preview flags', () => {
    const state: WorkspaceState = {
      tabs: [{ ...tab('pipeline:a'), preview: true }, tab('run:r1')],
      activeId: 'run:r1',
    }
    const { storage, data } = memoryStorage()

    saveWorkspace(state, storage)

    const raw = data.get(WORKSPACE_STORAGE_KEY)
    expect(raw).toBeDefined()
    expect(raw).not.toContain('title')
    expect(raw).not.toContain('preview')
    expect(JSON.parse(raw ?? 'null')).toEqual({
      tabs: ['pipeline:a', 'run:r1'],
      activeId: 'run:r1',
    })
  })

  it('survives a storage whose getItem throws (private mode)', () => {
    const storage: WorkspaceStorage = {
      getItem() {
        throw new Error('SecurityError: storage is disabled')
      },
      setItem() {
        throw new Error('QuotaExceededError')
      },
    }

    expect(loadWorkspace(storage)).toEqual(DEFAULT)
    expect(() =>
      saveWorkspace({ tabs: [tab('view:runs')], activeId: 'view:runs' }, storage),
    ).not.toThrow()
  })

  it('falls back to the default workspace on corrupted JSON', () => {
    const { storage } = memoryStorage({ [WORKSPACE_STORAGE_KEY]: '{"tabs":[' })
    expect(loadWorkspace(storage)).toEqual(DEFAULT)
  })

  it('ignores non-object payloads and empty tab lists', () => {
    expect(loadWorkspace(memoryStorage({ [WORKSPACE_STORAGE_KEY]: '42' }).storage)).toEqual(DEFAULT)
    expect(
      loadWorkspace(
        memoryStorage({ [WORKSPACE_STORAGE_KEY]: '{"tabs":[],"activeId":"x"}' }).storage,
      ),
    ).toEqual(DEFAULT)
  })

  it('drops malformed and duplicate ids and repairs a missing active id', () => {
    const { storage } = memoryStorage({
      [WORKSPACE_STORAGE_KEY]: JSON.stringify({
        tabs: ['view:runs', 'bogus', 'view:runs', 'run:r1', 7],
        activeId: 'view:missing',
      }),
    })

    expect(loadWorkspace(storage)).toEqual({ tabs: ['view:runs', 'run:r1'], activeId: 'view:runs' })
  })
})
