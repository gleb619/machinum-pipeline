import { describe, expect, it, vi } from 'vitest'
import { type TabRef, type WorkspaceState, tabFromId } from './routes'
import {
  type WorkspaceHistory,
  createMemoryHolder,
  evictableTabs,
  planTabTrim,
  trimTabs,
  useWorkspace,
} from './store'

function tab(id: string): TabRef {
  const ref = tabFromId(id)
  if (!ref) throw new Error(`unknown tab id in test: ${id}`)
  return ref
}

function previewTab(id: string): TabRef {
  return { ...tab(id), preview: true }
}

function ids(state: WorkspaceState): string[] {
  return state.tabs.map((entry) => entry.id)
}

function historySpy(): {
  history: WorkspaceHistory
  push: ReturnType<typeof vi.fn>
  replace: ReturnType<typeof vi.fn>
} {
  const push = vi.fn<(hash: string) => void>()
  const replace = vi.fn<(hash: string) => void>()
  return { history: { push, replace }, push, replace }
}

describe('workspace store', () => {
  it('acceptance #1: opening view:pipelines three times keeps one tab, active, and reorders nothing', () => {
    const { history, push } = historySpy()
    const workspace = useWorkspace({ history })
    const initial = workspace.getState()

    workspace.openTab(tab('view:pipelines'))
    workspace.openTab(tab('view:pipelines'))
    workspace.openTab(tab('view:pipelines'))

    const state = workspace.getState()
    expect(ids(state)).toEqual(['view:pipelines'])
    expect(state.activeId).toBe('view:pipelines')
    expect(state).toBe(initial)
    expect(push).not.toHaveBeenCalled()
  })

  it('acceptance #2: pipelines active -> open runs keeps pipelines first and adds exactly one tab', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('view:runs'))

    expect(ids(workspace.getState())).toEqual(['view:pipelines', 'view:runs'])
    expect(workspace.getState().activeId).toBe('view:runs')
  })

  it('acceptance #3: opening pipeline:a twice reuses the tab and the same state object', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('pipeline:a'))
    const opened = workspace.getState()
    const tabs = opened.tabs

    workspace.openTab(tab('pipeline:a'))

    expect(ids(workspace.getState())).toEqual(['view:pipelines', 'pipeline:a'])
    expect(workspace.getState()).toBe(opened)
    expect(workspace.getState().tabs).toBe(tabs)
  })

  it('acceptance #4: single-click A then B keeps one preview tab and B replaces A in place', () => {
    const workspace = useWorkspace()
    workspace.openTab(previewTab('pipeline:a'))
    workspace.openTab(previewTab('pipeline:b'))

    const state = workspace.getState()
    expect(ids(state)).toEqual(['view:pipelines', 'pipeline:b'])
    expect(state.activeId).toBe('pipeline:b')
    expect(state.tabs[1]?.preview).toBe(true)
    expect(state.tabs.filter((entry) => entry.preview === true)).toHaveLength(1)
  })

  it('acceptance #5: pin A, then single-click B -> A pinned plus B preview', () => {
    const workspace = useWorkspace()
    workspace.openTab(previewTab('pipeline:a'))
    workspace.pinTab('pipeline:a')
    workspace.openTab(previewTab('pipeline:b'))

    const state = workspace.getState()
    expect(ids(state)).toEqual(['view:pipelines', 'pipeline:a', 'pipeline:b'])
    expect(state.tabs[1]?.preview).toBeUndefined()
    expect(state.tabs[2]?.preview).toBe(true)
    expect(state.activeId).toBe('pipeline:b')
  })

  it('acceptance #6: closing the middle tab activates its right neighbour and preserves order', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('view:runs'))
    workspace.openTab(tab('view:router'))
    workspace.activate('view:runs')
    workspace.closeTab('view:runs')

    const state = workspace.getState()
    expect(ids(state)).toEqual(['view:pipelines', 'view:router'])
    expect(state.activeId).toBe('view:router')
  })

  it('acceptance #7: closing the last tab opens view:pipelines', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('run:r1'))
    workspace.closeTab('view:pipelines')
    expect(ids(workspace.getState())).toEqual(['run:r1'])

    workspace.closeTab('run:r1')
    const state = workspace.getState()
    expect(ids(state)).toEqual(['view:pipelines'])
    expect(state.activeId).toBe('view:pipelines')
  })

  it('preview replacement uses replaceState, while opening a preview uses pushState', () => {
    const { history, push, replace } = historySpy()
    const workspace = useWorkspace({ history })

    workspace.openTab(previewTab('pipeline:a'))
    workspace.openTab(previewTab('pipeline:b'))

    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('#/p/a')
    expect(replace).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('#/p/b')
  })

  it('closing an inactive tab keeps the active tab', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('view:runs'))
    workspace.closeTab('view:pipelines')

    const state = workspace.getState()
    expect(ids(state)).toEqual(['view:runs'])
    expect(state.activeId).toBe('view:runs')
  })

  it('pinning an already pinned tab and activating an unknown tab are no-ops', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('pipeline:a'))
    const pinned = workspace.getState()

    workspace.pinTab('pipeline:a')
    workspace.activate('view:missing')

    expect(workspace.getState()).toBe(pinned)
  })

  it('evictableTabs returns the oldest background doc only past the LRU bound', () => {
    const workspace = useWorkspace()
    for (let i = 0; i < 10; i += 1) workspace.openTab(tab(`pipeline:p${i}`))
    expect(evictableTabs(workspace.getState())).toBeNull()

    workspace.openTab(tab('pipeline:p10'))
    const victim = evictableTabs(workspace.getState())
    expect(victim?.id).toBe('pipeline:p0')

    expect(evictableTabs({ tabs: [tab('pipeline:only')], activeId: 'pipeline:only' })).toBeNull()
    expect(evictableTabs(workspace.getState(), 20)).toBeNull()
  })

  it('uses an injected holder so the shell owns reactivity', () => {
    const holder = createMemoryHolder()
    const workspace = useWorkspace({ holder })
    workspace.openTab(tab('view:settings'))
    expect(holder.get().activeId).toBe('view:settings')
  })

  it('setState restores a resolved workspace without touching history', () => {
    const { history, push, replace } = historySpy()
    const workspace = useWorkspace({ history })
    const restored = { tabs: [tab('view:runs')], activeId: 'view:runs' }

    workspace.setState(restored)

    expect(workspace.getState()).toBe(restored)
    expect(push).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('reorderTabs applies a permutation and replaces history without moving the active tab', () => {
    const { history, push, replace } = historySpy()
    const workspace = useWorkspace({ history })
    workspace.openTab(tab('view:runs'))
    workspace.openTab(tab('pipeline:a'))
    workspace.activate('view:runs')
    push.mockClear()
    replace.mockClear()

    const state = workspace.reorderTabs(['pipeline:a', 'view:pipelines', 'view:runs'])

    expect(ids(state)).toEqual(['pipeline:a', 'view:pipelines', 'view:runs'])
    expect(state.activeId).toBe('view:runs')
    expect(push).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('#/runs')
  })

  it('reorderTabs ignores non-permutations without touching history', () => {
    const { history, push, replace } = historySpy()
    const workspace = useWorkspace({ history })
    workspace.openTab(tab('view:runs'))
    push.mockClear()
    replace.mockClear()
    const before = workspace.getState()

    const invalid: string[][] = [
      [],
      ['view:pipelines'],
      ['view:pipelines', 'view:pipelines'],
      ['view:pipelines', 'view:missing'],
      ['view:pipelines', 'view:runs', 'view:router'],
    ]
    for (const candidate of invalid) {
      expect(workspace.reorderTabs(candidate)).toBe(before)
    }

    expect(workspace.getState()).toBe(before)
    expect(push).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('closeTabs uses the right survivor of the leftmost closed position in original order', () => {
    const { history, push } = historySpy()
    const workspace = useWorkspace({ history })
    workspace.openTab(tab('view:runs'))
    workspace.openTab(tab('view:router'))
    workspace.openTab(tab('view:workers'))
    workspace.activate('view:runs')
    push.mockClear()

    const state = workspace.closeTabs(['view:router', 'view:runs'])

    expect(ids(state)).toEqual(['view:pipelines', 'view:workers'])
    expect(state.activeId).toBe('view:workers')
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('#/workers')
  })

  it('closeTabs falls back to the left neighbour and ignores unknown ids', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('view:runs'))
    workspace.openTab(tab('view:router'))
    workspace.activate('view:router')

    const state = workspace.closeTabs(['view:router', 'run:missing'])

    expect(ids(state)).toEqual(['view:pipelines', 'view:runs'])
    expect(state.activeId).toBe('view:runs')
  })

  it('closeTabs keeps a surviving active tab and treats empty/unknown-only input as a no-op', () => {
    const { history, push } = historySpy()
    const workspace = useWorkspace({ history })
    workspace.openTab(tab('view:runs'))
    workspace.activate('view:pipelines')
    push.mockClear()
    const before = workspace.getState()

    expect(workspace.closeTabs([])).toBe(before)
    expect(workspace.closeTabs(['run:missing'])).toBe(before)
    expect(push).not.toHaveBeenCalled()

    const state = workspace.closeTabs(['view:runs'])

    expect(ids(state)).toEqual(['view:pipelines'])
    expect(state.activeId).toBe('view:pipelines')
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('#/pipelines')
  })

  it('closeTabs closes every tab and falls back to the pipelines floor in one push', () => {
    const { history, push } = historySpy()
    const workspace = useWorkspace({ history })
    workspace.openTab(tab('view:runs'))
    push.mockClear()

    const state = workspace.closeTabs(['view:pipelines', 'view:runs'])

    expect(ids(state)).toEqual(['view:pipelines'])
    expect(state.activeId).toBe('view:pipelines')
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('#/pipelines')
  })

  it('planTabTrim closes the oldest tabs first and never the active one', () => {
    const state: WorkspaceState = {
      tabs: [
        tab('view:pipelines'),
        tab('pipeline:a'),
        tab('pipeline:b'),
        tab('pipeline:c'),
        tab('pipeline:d'),
      ],
      activeId: 'pipeline:d',
    }

    expect(planTabTrim(state, 3)).toEqual(['view:pipelines', 'pipeline:a'])
    expect(planTabTrim(state, 4)).toEqual(['view:pipelines'])
    expect(planTabTrim(state, 5)).toEqual([])
    expect(planTabTrim(state, 0)).toEqual([])
    expect(planTabTrim(state, Number.POSITIVE_INFINITY)).toEqual([])
    expect(planTabTrim({ tabs: [tab('pipeline:a')], activeId: 'pipeline:a' }, 0)).toEqual([])
  })

  it('planTabTrim respects the eviction guard and leaves excess tabs when all are protected', () => {
    const state: WorkspaceState = {
      tabs: [tab('pipeline:a'), tab('pipeline:b'), tab('pipeline:c')],
      activeId: 'pipeline:c',
    }

    expect(planTabTrim(state, 1, (entry) => entry.id !== 'pipeline:a')).toEqual(['pipeline:b'])
    expect(planTabTrim(state, 1, () => false)).toEqual([])

    const protectedState = trimTabs(state, 1, () => false)
    expect(protectedState).toBe(state)
    expect(planTabTrim(state, 1, (entry) => entry.id !== 'pipeline:c')).toEqual([
      'pipeline:a',
      'pipeline:b',
    ])
  })

  it('trimTabs applies the plan without disturbing the active id', () => {
    const state: WorkspaceState = {
      tabs: [tab('view:pipelines'), tab('pipeline:a'), tab('pipeline:b')],
      activeId: 'pipeline:b',
    }

    const trimmed = trimTabs(state, 2)
    expect(ids(trimmed)).toEqual(['pipeline:a', 'pipeline:b'])
    expect(trimmed.activeId).toBe('pipeline:b')
    expect(trimTabs(state, 3)).toBe(state)
  })

  it('useWorkspace enforces a live maxTabs on every commit', () => {
    let max = 3
    const workspace = useWorkspace({ maxTabs: () => max })

    for (const id of ['pipeline:a', 'pipeline:b', 'pipeline:c', 'pipeline:d', 'pipeline:e']) {
      workspace.openTab(tab(id))
    }

    expect(ids(workspace.getState())).toEqual(['pipeline:c', 'pipeline:d', 'pipeline:e'])
    expect(workspace.getState().activeId).toBe('pipeline:e')

    max = 2
    workspace.openTab(tab('pipeline:f'))
    expect(ids(workspace.getState())).toEqual(['pipeline:e', 'pipeline:f'])
  })

  it('openRightTab shows a second document without stealing the active tab', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('file:chapters/normalized/chapter1.md'))

    const state = workspace.openRightTab(tab('file:chapters/ru/chapter1.md'))

    expect(ids(state)).toEqual([
      'view:pipelines',
      'file:chapters/normalized/chapter1.md',
      'file:chapters/ru/chapter1.md',
    ])
    expect(state.activeId).toBe('file:chapters/normalized/chapter1.md')
    expect(state.rightTabId).toBe('file:chapters/ru/chapter1.md')
  })

  it('openRightTab reuses the open tab, pins a preview, and is a no-op when already right', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('file:chapters/normalized/chapter1.md'))
    workspace.openTab(previewTab('file:chapters/ru/chapter1.md'))

    const state = workspace.openRightTab(tab('file:chapters/ru/chapter1.md'))

    expect(ids(state)).toEqual([
      'view:pipelines',
      'file:chapters/normalized/chapter1.md',
      'file:chapters/ru/chapter1.md',
    ])
    expect(state.tabs[2]?.preview).toBeUndefined()
    expect(state.rightTabId).toBe('file:chapters/ru/chapter1.md')
    expect(workspace.openRightTab(tab('file:chapters/ru/chapter1.md'))).toBe(state)
  })

  it('closeRightTab clears the slot but keeps the tab open', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('file:chapters/normalized/chapter1.md'))
    workspace.openRightTab(tab('file:chapters/ru/chapter1.md'))

    const state = workspace.closeRightTab()

    expect(state.rightTabId).toBeNull()
    expect(ids(state)).toContain('file:chapters/ru/chapter1.md')
  })

  it('closing the right-slot tab clears the slot', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('file:chapters/normalized/chapter1.md'))
    workspace.openRightTab(tab('file:chapters/ru/chapter1.md'))

    const state = workspace.closeTab('file:chapters/ru/chapter1.md')

    expect(state.rightTabId).toBeNull()
    expect(ids(state)).toEqual(['view:pipelines', 'file:chapters/normalized/chapter1.md'])
  })

  it('batch close and tab trimming clear a right slot that lost its tab', () => {
    const workspace = useWorkspace()
    workspace.openTab(tab('file:chapters/normalized/chapter1.md'))
    workspace.openRightTab(tab('file:chapters/ru/chapter1.md'))

    const closed = workspace.closeTabs([
      'file:chapters/normalized/chapter1.md',
      'file:chapters/ru/chapter1.md',
    ])
    expect(closed.rightTabId).toBeNull()

    const trimmed = trimTabs(
      {
        tabs: [tab('file:a.md'), tab('file:b.md')],
        activeId: 'file:a.md',
        rightTabId: 'file:b.md',
      },
      1,
    )
    expect(ids(trimmed)).toEqual(['file:a.md'])
    expect(trimmed.rightTabId).toBeNull()
  })

  it('useWorkspace trims a restored state to maxTabs and honours canEvict', () => {
    const workspace = useWorkspace({
      maxTabs: 2,
      canEvict: (entry) => entry.id !== 'pipeline:a',
    })

    workspace.setState({
      tabs: [tab('pipeline:a'), tab('pipeline:b'), tab('pipeline:c')],
      activeId: 'pipeline:c',
    })

    expect(ids(workspace.getState())).toEqual(['pipeline:a', 'pipeline:c'])
    expect(workspace.getState().activeId).toBe('pipeline:c')
  })
})
