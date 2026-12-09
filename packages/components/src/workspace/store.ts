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
  /**
   * §10.9 memory policy: maximum simultaneously open tabs. `0` (or a non-finite/negative value)
   * means unlimited. Pass a getter so a live `settings.ui.memory.maxOpenTabs` change applies to
   * the next workspace mutation without rebuilding the store.
   */
  maxTabs?: number | (() => number)
  /**
   * Trimming guard: return `false` to protect a tab from automatic eviction. The active tab is
   * always protected regardless of this predicate.
   */
  canEvict?: (tab: TabRef) => boolean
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
  /** Show `ref` beside the active document without changing the active tab. */
  openRightTab(ref: TabRef): WorkspaceState
  /** Clear the second document slot; the tab stays open in the strip. */
  closeRightTab(): WorkspaceState
}

function pinnedCopy(tab: TabRef): TabRef {
  return { id: tab.id, kind: tab.kind, title: tab.title }
}

function normalizeTab(ref: TabRef): TabRef {
  return ref.preview === true
    ? { id: ref.id, kind: ref.kind, title: ref.title, preview: true }
    : pinnedCopy(ref)
}

/**
 * §10.9 memory policy: ids to close so `state` fits `max`, oldest tab first.
 *
 * The active tab is never evicted (it is the one the user is looking at), and `canEvict` protects
 * dirty pipeline tabs. When every excess tab is protected the plan is shorter than the excess:
 * exceeding the limit is preferable to silently discarding unsaved work.
 */
export function planTabTrim(
  state: WorkspaceState,
  max: number,
  canEvict?: (tab: TabRef) => boolean,
): string[] {
  if (!Number.isFinite(max) || max <= 0) return []
  let excess = state.tabs.length - max
  if (excess <= 0) return []
  const evicted: string[] = []
  for (const tab of state.tabs) {
    if (excess <= 0) break
    if (tab.id === state.activeId) continue
    if (canEvict && !canEvict(tab)) continue
    evicted.push(tab.id)
    excess -= 1
  }
  return evicted
}

/** Apply {@link planTabTrim}; returns the same object when nothing is evicted. */
export function trimTabs(
  state: WorkspaceState,
  max: number,
  canEvict?: (tab: TabRef) => boolean,
): WorkspaceState {
  const evicted = planTabTrim(state, max, canEvict)
  if (evicted.length === 0) return state
  const gone = new Set(evicted)
  const tabs = state.tabs.filter((tab) => !gone.has(tab.id))
  const rightTabId =
    state.rightTabId && gone.has(state.rightTabId) ? null : (state.rightTabId ?? null)
  return { tabs, activeId: state.activeId, rightTabId }
}

/** Drop a right slot whose tab is no longer open; returns the same object when it still is. */
function dropDanglingRightTab(state: WorkspaceState): WorkspaceState {
  const right = state.rightTabId ?? null
  if (right === null) return state
  if (state.tabs.some((tab) => tab.id === right)) return state
  return { ...state, rightTabId: null }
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
  const canEvict = options.canEvict

  function maxTabs(): number {
    const value = options.maxTabs
    const max = typeof value === 'function' ? value() : value
    return typeof max === 'number' && Number.isFinite(max) ? max : 0
  }

  /** Keep the active tab and fold over-limit tabs into the same commit (one history step). */
  function fit(state: WorkspaceState): WorkspaceState {
    return trimTabs(state, maxTabs(), canEvict)
  }

  function commit(next: WorkspaceState, mode: 'push' | 'replace'): WorkspaceState {
    const previous = holder.get()
    // A mutation that does not mention the second slot keeps the one already on screen.
    const merged: WorkspaceState =
      next.rightTabId === undefined ? { ...next, rightTabId: previous.rightTabId ?? null } : next
    const fitted = fit(merged)
    holder.set(fitted)
    const active = fitted.tabs.find((tab) => tab.id === fitted.activeId) ?? fitted.tabs[0]
    if (active) {
      if (mode === 'replace') replaceWorkspace(active, history)
      else pushWorkspace(active, history)
    }
    options.onChange?.(fitted)
    return fitted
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
      const fitted = fit(dropDanglingRightTab(state))
      holder.set(fitted)
      options.onChange?.(fitted)
      return fitted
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
      const rightTabId = state.rightTabId === id ? null : (state.rightTabId ?? null)
      return commit({ tabs: remaining, activeId, rightTabId }, 'push')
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
      const rightTabId =
        state.rightTabId && closed.has(state.rightTabId) ? null : (state.rightTabId ?? null)
      return commit({ tabs, activeId, rightTabId }, 'push')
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

    /**
     * Second document slot: adds the tab when missing but never steals the active tab. A preview
     * incarnation is pinned, because the slot now holds an explicit document.
     */
    openRightTab(ref) {
      const state = holder.get()
      const incoming = normalizeTab(ref)
      if (state.rightTabId === incoming.id && state.tabs.some((tab) => tab.id === incoming.id)) {
        return state
      }
      const tabs = state.tabs.some((tab) => tab.id === incoming.id)
        ? state.tabs.map((tab) =>
            tab.id === incoming.id && tab.preview === true ? pinnedCopy(tab) : tab,
          )
        : [...state.tabs, incoming]
      return commit({ tabs, activeId: state.activeId, rightTabId: incoming.id }, 'push')
    },

    closeRightTab() {
      const state = holder.get()
      if (!state.rightTabId) return state
      return commit({ tabs: state.tabs, activeId: state.activeId, rightTabId: null }, 'push')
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
