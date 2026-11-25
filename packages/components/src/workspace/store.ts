/**
 * Pure workspace store (layout.md §10.9).
 *
 * One `tabs[] + activeId` for both skins: the web renders it as a tab strip, the TUI as an
 * accordion. No Vue and no DOM: the shell injects a state holder and a history adapter.
 */

import {
  DEFAULT_TAB_ID,
  type TabRef,
  type WorkspaceState,
  defaultWorkspaceState,
  tabToHash,
} from './routes'

/** Mutable cell behind the store; tests use {@link createMemoryHolder}, Vue wraps a `shallowRef`. */
export interface WorkspaceHolder {
  get(): WorkspaceState
  set(state: WorkspaceState): void
}

export function createMemoryHolder(
  initial: WorkspaceState = defaultWorkspaceState(),
): WorkspaceHolder {
  let current = initial
  return {
    get: () => current,
    set: (next) => {
      current = next
    },
  }
}

/**
 * Host history surface. The browser shell wires
 * `{ push: (hash) => history.pushState(null, '', hash), replace: ... }`; tests pass spies.
 */
export interface WorkspaceHistory {
  push(hash: string): void
  replace(hash: string): void
}

/** Record a workspace history step (open / focus / pin / close). */
export function pushWorkspace(tab: TabRef, history?: WorkspaceHistory | null): void {
  history?.push(tabToHash(tab))
}

/** Replace the current history entry (a preview replaced in place). */
export function replaceWorkspace(tab: TabRef, history?: WorkspaceHistory | null): void {
  history?.replace(tabToHash(tab))
}

export interface WorkspaceOptions {
  holder?: WorkspaceHolder
  history?: WorkspaceHistory | null
  onChange?: (state: WorkspaceState) => void
}

export interface WorkspaceStore {
  readonly state: WorkspaceState
  readonly tabs: TabRef[]
  readonly activeId: string
  getState(): WorkspaceState
  /** Restore a resolved workspace without touching browser history. */
  setState(state: WorkspaceState): WorkspaceState
  openTab(ref: TabRef): WorkspaceState
  pinTab(id: string): WorkspaceState
  closeTab(id: string): WorkspaceState
  closeTabs(ids: string[]): WorkspaceState
  reorderTabs(ids: string[]): WorkspaceState
  activate(id: string): WorkspaceState
}

function pinnedCopy(tab: TabRef): TabRef {
  return { id: tab.id, kind: tab.kind, title: tab.title }
}

function normalizeTab(ref: TabRef): TabRef {
  return ref.preview === true
    ? { id: ref.id, kind: ref.kind, title: ref.title, preview: true }
    : pinnedCopy(ref)
}

/** True when `ids` is a permutation of the tab ids in `tabs`. */
function isPermutation(ids: string[], tabs: TabRef[]): boolean {
  if (ids.length !== tabs.length) return false
  const current = new Set(tabs.map((tab) => tab.id))
  if (current.size !== tabs.length) return false
  const seen = new Set<string>()
  for (const id of ids) {
    if (!current.has(id) || seen.has(id)) return false
    seen.add(id)
  }
  return true
}

export function useWorkspace(options: WorkspaceOptions = {}): WorkspaceStore {
  const holder = options.holder ?? createMemoryHolder()
  const history = options.history ?? null

  function commit(next: WorkspaceState, mode: 'push' | 'replace'): WorkspaceState {
    holder.set(next)
    const active = next.tabs.find((tab) => tab.id === next.activeId) ?? next.tabs[0]
    if (active) {
      if (mode === 'replace') replaceWorkspace(active, history)
      else pushWorkspace(active, history)
    }
    options.onChange?.(next)
    return next
  }

  return {
    get state() {
      return holder.get()
    },

    get tabs() {
      return holder.get().tabs
    },

    get activeId() {
      return holder.get().activeId
    },

    getState: () => holder.get(),

    setState(state) {
      holder.set(state)
      options.onChange?.(state)
      return state
    },

    /**
     * Rule 1: open means reveal. Rule 4: at most one preview tab; a pinned entry point upgrades
     * an existing preview and every entry point opens pinned unless it says otherwise.
     */
    openTab(ref) {
      const state = holder.get()
      const incoming = normalizeTab(ref)
      const index = state.tabs.findIndex((tab) => tab.id === incoming.id)
      if (index !== -1) {
        const existing = state.tabs[index]
        if (!existing) return state
        const wantsPinned = incoming.preview !== true
        if (state.activeId === incoming.id && (!wantsPinned || existing.preview !== true)) {
          return state
        }
        const tabs = state.tabs.map((tab, i) =>
          i === index && wantsPinned ? pinnedCopy(tab) : tab,
        )
        return commit({ tabs, activeId: incoming.id }, 'push')
      }

      if (incoming.preview === true) {
        const previewIndex = state.tabs.findIndex((tab) => tab.preview === true)
        if (previewIndex !== -1) {
          const tabs = state.tabs.map((tab, i) => (i === previewIndex ? incoming : tab))
          return commit({ tabs, activeId: incoming.id }, 'replace')
        }
      }

      return commit({ tabs: [...state.tabs, incoming], activeId: incoming.id }, 'push')
    },

    /** Pin the preview tab; already pinned (or unknown) is a no-op. */
    pinTab(id) {
      const state = holder.get()
      const tab = state.tabs.find((candidate) => candidate.id === id)
      if (!tab || tab.preview !== true) return state
      const tabs = state.tabs.map((candidate) =>
        candidate.id === id ? pinnedCopy(candidate) : candidate,
      )
      return commit({ tabs, activeId: state.activeId }, 'push')
    },

    /** Rule 5: right neighbour wins, else left, else the pipelines floor. */
    closeTab(id) {
      const state = holder.get()
      const index = state.tabs.findIndex((tab) => tab.id === id)
      if (index === -1) return state
      const remaining = state.tabs.filter((_, i) => i !== index)
      if (remaining.length === 0) {
        return commit(defaultWorkspaceState(), 'push')
      }
      let activeId = state.activeId
      if (state.activeId === id) {
        const right = remaining[index]
        const left = remaining[index - 1]
        activeId = (right ?? left)?.id ?? DEFAULT_TAB_ID
      }
      return commit({ tabs: remaining, activeId }, 'push')
    },

    /**
     * Close a set of tabs in one history step. A closed active tab falls to the nearest survivor
     * right of the leftmost closed position, then left, then the pipelines floor.
     */
    closeTabs(ids) {
      const state = holder.get()
      if (ids.length === 0) return state
      const requested = new Set(ids)
      const closed = new Set(state.tabs.filter((tab) => requested.has(tab.id)).map((tab) => tab.id))
      if (closed.size === 0) return state

      const tabs = state.tabs.filter((tab) => !closed.has(tab.id))
      if (tabs.length === 0) return commit(defaultWorkspaceState(), 'push')

      let activeId = state.activeId
      if (closed.has(state.activeId)) {
        const leftmost = state.tabs.findIndex((tab) => closed.has(tab.id))
        const right = state.tabs.slice(leftmost + 1).find((tab) => !closed.has(tab.id))
        const left = state.tabs
          .slice(0, leftmost)
          .reverse()
          .find((tab) => !closed.has(tab.id))
        const neighbour = right ?? left
        if (!neighbour) return commit(defaultWorkspaceState(), 'push')
        activeId = neighbour.id
      }
      return commit({ tabs, activeId }, 'push')
    },

    /** Reorder tabs to a permutation of the current ids; invalid input is a no-op. */
    reorderTabs(ids) {
      const state = holder.get()
      if (!isPermutation(ids, state.tabs)) return state
      const byId = new Map(state.tabs.map((tab) => [tab.id, tab]))
      const tabs: TabRef[] = []
      for (const id of ids) {
        const tab = byId.get(id)
        if (!tab) return state
        tabs.push(tab)
      }
      return commit({ tabs, activeId: state.activeId }, 'replace')
    },

    /** Rule 1: focussing the active tab is a no-op (no remount, refetch or scroll reset). */
    activate(id) {
      const state = holder.get()
      if (!state.tabs.some((tab) => tab.id === id)) return state
      if (state.activeId === id) return state
      return commit({ tabs: state.tabs, activeId: id }, 'push')
    },
  }
}

/**
 * Rule 6: the oldest clean background document tab to evict from the web `<KeepAlive>` cache.
 * Returns `null` until the document count exceeds `max`. Cached-eviction never closes the tab.
 */
export function evictableTabs(state: WorkspaceState, max = 10): TabRef | null {
  const docs = state.tabs.filter((tab) => tab.kind === 'doc')
  if (docs.length <= max) return null
  return docs.find((tab) => tab.id !== state.activeId) ?? null
}

export type { TabRef, WorkspaceState } from './routes'
