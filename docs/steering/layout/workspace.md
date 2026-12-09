# Layout — workspace, tabs, accordion

> Part of [the layout contract](../layout.md).

## Workspace

### 10.9 Workspace: tabs, accordion, and the sidebar

**Status: shipped** (web in §10.8 step 1; TUI in step 6 / phase 3).

One navigation state for both skins. The web renders it as a horizontal **tab strip**, the TUI as a vertical
**accordion**. They are the same `tabs[] + activeId`, so no screen gets a "web-only" or "sidebar-only" home.

```ts
type TabKind = 'view' | 'doc'
interface TabRef {
  id: string        // stable, derived from the thing — never from the click
  kind: TabKind
  title: string
  preview?: boolean // single transient tab, see rule 4
}
interface WorkspaceState {
  tabs: TabRef[]
  activeId: string
  rightTabId?: string | null // second document slot, see rule 10
}
```

| kind | `id` | title | instances |
|---|---|---|---|
| view | `view:info` | `Info` | 1 |
| view | `view:pipelines` | `Pipelines` | 1 |
| view | `view:runs` | `Runs` | 1 |
| view | `view:router` | `Router` | 1 |
| view | `view:workers` | `Workers` | 1 |
| view | `view:settings` | `Settings` | 1 |
| doc | `pipeline:<declared>` | `<basename>.ts` | 1 |
| doc | `run:<runId>` | `run <short id>` | 1 |

Rules:

1. **Open means reveal.** Every entry point — rail icon, `1`–`4`, quick-open, deep link, row click — calls the same
   `openTab(ref)`. If the id is already open it becomes active *in place*: never appended twice, never reordered.
   Clicking the active tab is a no-op (no remount, refetch or scroll reset).
2. **The sidebar is navigation, not a tab.** Rail icons map to the singleton `view:` ids; the expanded panel lists
   documents and opens `doc` tabs. `Info` is the first rail position (`#/info`, the `mt info` cards); its panel shows
   a short project-overview action, never a fake document list. No screen exists *only* under the sidebar — the TUI
   has none and deep links must work.
   The expanded panel body always follows the rail's active screen (`activeRoute`); a persisted `sidebar.panel` is
   the boot default only.
3. **Stable order.** Tab order = open order. Closing a tab does not reorder the rest; the rail order (§2) is fixed and
   independent of it.
4. **Preview tab.** A single click on a pipeline or run row opens/replaces one *preview* tab (italic title; `*` prefix
   in the TUI). The next single click replaces it instead of adding another; double-click / `Enter` / first edit pins
   it (`preview = false`). At most one preview exists. Rail icons, quick-open, deep links (and the TUI number keys)
   always open pinned tabs. This is what stops "20 pipelines visited → 20 tabs".
5. **Close.** `×` or middle-click (web), `x` / `Ctrl+W` (TUI). Closing the active tab activates the right neighbour,
   else the left; closing the last tab opens `view:pipelines` — the workspace is never empty. Closing a `run:` tab
   drops its SSE subscription; dirty `pipeline:` tabs confirm first.
6. **Keep-alive.** Switching tabs preserves scroll, filters, editor buffer/cursor and subscriptions. Web:
   `<KeepAlive>` over the tab views with a bounded LRU controlled by `settings.ui.memory.keepAliveTabs` (default 5,
   oldest clean background tab evicted on the next open). `memory.maxOpenTabs` (default 20, 0 = unlimited) closes
   the oldest non-active, non-dirty tab first; `memory.pauseBackground` pauses hidden run tabs. A hidden run tab also
   unmounts its Vue Flow canvas (`GraphCanvas.vue`) and re-mounts it from the plain node/edge snapshot; a hidden editor
   disposes only the per-tab Monaco widget because the text model and TypeScript worker are page-shared. TUI: components stay mounted; view state lives in the store, not in the widget.
7. **Refresh budget.** Run state arrives over the shared live feed (`api/live/*`, T441): one transport per tab,
   `sse` then `poll`, and the §6 cadence (3 s active, 30 s idle) exists only as the `offline` fallback. A view
   refetches when a pushed snapshot's `rev` for its run changed, so an unchanged run costs nothing. Background tabs
   pause. Exactly one SSE subscription per open `run:` id, owned by that tab.
8. **Restore.** Web persists `{ tabs: string[], activeId, rightTabId? }` under `localStorage` key `mt-workspace`
   (try/catch). Only ids are stored; titles are re-resolved on load. Unknown ids (renamed pipeline, pruned run) are
   dropped; if nothing remains, `view:pipelines` opens. The right slot is restored only when its id resolves to a tab
   that is still open. TUI keeps workspace state in memory for now.
9. **No nesting.** One tab strip per window. In the TUI the views column and the workspace accordion are the same
   control; never render a second strip inside a pane.
10. **Second document slot.** `rightTabId` names a `file:` or `run:` tab rendered beside the active document in a
    second workspace pane. Opening the slot adds the tab when missing but never steals the active tab; the same
    document in both panes collapses to one reader. Closing the slot's tab (one by one, in a batch, or by the tab
    limit) clears the slot. A pipeline tab keeps the editor/graph layout; the slot is hidden, not closed, while a
    pipeline or view tab is active. Proportional scroll sync follows the same helper as the in-tab chapter compare.

#### Web: tab strip

```text
┌─ Toolbar ────────────────────────────────────────────────────────────────┐
│ Mt ▸ books.ts       [▶ Run] [⏸ Pause] …                                    │
├──────────────────────────────────────────────────────────────────────────┤
│ ▎books.ts × │ pipelines × │ runs × │ router × │ run 8f3a × │  ⌄           │  tab strip
└──────────────────────────────────────────────────────────────────────────┘
```

- 32 px tall, under the toolbar and above the toast row and splitter. Active: `bg-gray-100 text-gray-900`, 2 px top
  accent in `text-blue-400`; inactive `text-gray-600`, hover `text-gray-800`.
- Each tab: kind icon, title (truncated, `max-w-[200px]`), close `×` (shown on hover unless active), dirty dot for
  unsaved pipelines, italic for preview. A `run:` tab title is `run <short id>` and carries the §5 state badge
  (uppercase label, state colour) that updates from the tab's SSE stream.
- Overflow: horizontal scroll plus a `⌄` menu listing every tab. `Ctrl+K` `N` / `Ctrl+K` `P` cycle in open order,
  `Ctrl+K` `O` quick-opens, `×` or middle-click closes (§7). Browser-reserved chords never appear here. Never shrink
  a tab below 80 px — scroll instead.
- Never an empty frame: `view:pipelines` is the floor.

#### TUI: accordion (same state)

A horizontal strip truncates titles to uselessness and costs a row on every screen. The TUI renders the **same list**
vertically: one line per open tab, with the active one expanded in place.

```text
┌ Views ──────────────┬ Run detail · 8f3a ────────────────────────────────┐
│ ▾ Pipelines         │ state  RUNNING   step 3/7   items 120            │
│   ▸ Runs            │ ─────────────────────────────────────────────── │
│   ▸ books.ts        │ ✓ parse   ✓ translate   • validate   …          │
│   ▸ run 8f3a        │                                                 │
└─────────────────────┴─────────────────────────────────────────────────┘
```

- Width ≥ 100 cols: two columns — views column (24–32 cols, resizable with the §10.6 keys) + active view. Below 100
  cols: one column, accordion mode — every tab is a one-line header and only `activeId` is expanded.
- At most one section is expanded; expanding a header *is* `openTab`, so it cannot duplicate anything.
- A `run:` header reads `run <short id>` plus the §5 state badge (uppercase, ANSI colour) from the same SSE stream
  as the pane below it.
- Keys: `↑`/`↓` move over headers, `Enter` activates, `Tab`/`Shift+Tab` cycle, `1`–`4` open-or-focus singleton views,
  `x`/`Ctrl+W` closes, `Ctrl+B` toggles the views column, `Ctrl+P` quick-opens (fuzzy over open tabs, then pipelines
  and runs). These are TUI-owned terminal keys; they are not web bindings.
- Rows inside the expanded section reuse §4–§6 verbatim. The accordion is a second renderer, not a second data path.

#### Deep links and restore

Web routes are **hash routes** — the SPA is served as static files at whatever path `mt serve` uses, so a
fragment is the only routing surface that needs no server rewrite. Each route maps 1:1 to a tab id; every route
is open-or-focus, never a second copy:

| Route | Tab |
|---|---|
| `#/info` | `view:info` |
| `#/pipelines` | `view:pipelines` |
| `#/runs` | `view:runs` |
| `#/router` | `view:router` |
| `#/workers` | `view:workers` |
| `#/settings` | `view:settings` |
| `#/p/<declared>` (literal `/`, e.g. `#/p/pipelines/books.ts`) | `pipeline:<declared>` |
| `#/runs/<id>` | `run:<id>` |

- Browser back/forward walks **workspace history** (open, focus, close, preview replacement), not document reloads.
  Push history on open/activate/pin; use `replaceState` when a preview is replaced in place.
- Pipeline routes keep `/` literal and percent-encode only each path segment. The legacy single-segment spelling
  (`#/p/pipelines%2Fbooks.ts`) still parses, but boot and `hashchange` rewrite it to the canonical form.
- Load precedence: **URL > `mt-workspace` restore > default**. A valid URL wins over persisted state; a route that
  cannot be resolved (unknown `:declared`, pruned run) drops that tab, rewrites the hash to `#/pipelines`, and opens
  `view:pipelines` if nothing else remains. Unknown ids loaded from restore are dropped silently (§10.9 rule 8).
- `pipeline:` / `run:` routes must work on a cold load with an empty store; they never depend on the sidebar.
- The workspace has three layout modes: `editor` (main only), `split` (main + flow at 60/40) and `flow` (flow only).
  The compact `WorkspaceHeader` above the panes owns the segmented control; `Alt+G` cycles
  editor → split → flow → editor. The split mode remembers `settings.ui.split` (minimum 25 % per pane).
- Flow/graph modes exist only for `pipeline:` tabs. Non-pipeline tabs (`run:`, `router`, `workers`, `info`) always render
  the main pane at full width — including while `mode === 'flow'` — so the last pipeline's editor never leaks into
  another screen.
- The header places the compact **Explain** button immediately before the layout group; it is disabled unless a
  `pipeline:` tab is active and toggles the right-hand explanation drawer.
- Shell preferences are durable in `.mt/ui-settings.json` (gitignored; `mt.json -> settings.ui` is a
  read-only base) (`mode`, `split`, `sidebar`, `editor`) and are mirrored to
  `localStorage['mt-ui-settings']`. Precedence: local > overlay > `mt.json` base > built-in. The old
  `mt-sidebar`, `mt-split` and `mt-graph-visible` keys migrate once and are removed.
- The Explain drawer is a right-hand overlay for the active `pipeline:` tab, fed by
  `GET /api/pipelines/explain?declared=`. It renders the pure explanation model (per-pipeline steps,
  descriptions, cardinality, retry/onError, warnings); it never imports pipeline code.
- Web shortcuts use `Alt` + `event.code` (`shell/keymap.ts`) and are ignored while an input, textarea, select or
  contenteditable element owns the keystroke. Holding `Alt` reveals `data-tooltip` hotkey bubbles.
- TUI equivalent (planned): startup flags `--view <pipelines|runs|router|workers>`, `--run <id>`,
  `--pipeline <declared>` instead of URLs, same precedence (flag > in-memory restore > default). An unknown flag value
  prints the §6 error text and opens the default view.

#### State ownership

| Scope | Owner | State |
|---|---|---|
| Global | one workspace store per window | `tabs[]`, `activeId`, `settings.ui` (`mode`, `split`, `sidebar`, editor prefs), theme |
| Per tab | that tab's component | scroll, cursor/selection, filters/search, graph viewport and node positions, one SSE subscription (`run:` tabs only) |
| Host | `HostAdapter` | native tab/editor state, `vscode.getState()` (graph viewport, selected node) where the host has no URL |

- Nothing in the per-tab column is persisted globally; switching tabs must not leak a filter or selection into a
  sibling tab.
- Toolbar actions read the active tab's run/pipeline (§10.3), never a focused row in another panel.
- Deep links and restore only rebuild the global column; per-tab state is re-derived (and lost) on a cold load.

#### Why not tabs *and* an accordion at once

- Tabs answer "which parallel context am I in?"; the accordion answers "what is open and what is inside it?" Showing
  both costs width and splits the single source of truth.
- Choose by host, not by taste: web = tab strip at every width (below 768 px the sidebar is an overlay drawer);
  TUI = views column + accordion. Never a second strip inside a pane.
- Both must survive a cold restore and a deep link to `run:<id>` / `pipeline:<declared>`, which open-or-focus the
  matching tab.

#### Acceptance tests (both skins)

| # | Action | Assert |
|---|---|---|
| 1 | Click the Pipelines rail icon 3× | exactly 1 tab, active, no extra fetch |
| 2 | Pipelines active → click Runs icon | 2 tabs, Pipelines still first |
| 3 | Open `pipeline:a`, then click it again | 1 tab, same scroll/state |
| 4 | Single-click pipeline A row, then B row | one preview tab, B replaces A |
| 5 | Pin A, then single-click B | A pinned + B preview, 2 tabs |
| 6 | Close the middle tab | right neighbour active, order preserved |
| 7 | Close the last tab | `view:pipelines` opens |
| 8 | Restore with a stale `pipeline:gone` id | id dropped, other tabs intact |
| 9 | TUI: press `2` three times | one Runs tab, active, order unchanged |
| 10 | Reload / detach, reopen (web) | same tab ids and active tab |
