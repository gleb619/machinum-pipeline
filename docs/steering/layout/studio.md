# Layout — Studio shell

> Part of [the layout contract](../layout.md).

## 10. Studio shell (target layout)

**Status: shipped** (web). The TUI adopts the same workspace tabs/accordion contract in phase 3 (§10.8,
§10.9) — the shell is not web-only. The TUI has no editor or graph pane, so §10.4–§10.6 apply to web only. §1–§9
stay valid: screens, labels, colours and states are reused inside the new shell.

### 10.1 Skeleton

This is the **web** host. In VS Code the editor pane is the native editor and the sidebar/toolbar/status bar are native
VS Code UI; the graph pane is the shared component ([§11](hosts.md#11-hosts-web-and-vs-code-shared-components)).

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Mt  ▸ pipeline.ts      [Run] [Pause] [Stop]        [Auto-layout] [Save]    │ toolbar
├────────────────────────────────────────────────────────────────────────────┤
│ Workspace                                        [Editor | Split | Flow]   │ workspace header
├────────────────────────────────────────────────────────────────────────────┤
│ ▎pipeline.ts × │ run 8f3a × │ pipelines × │ …                       ⌄      │ tab strip
├──┬─────────────────────────────┬─┬───────────────────────────────────────┤
│☰ │ editor tab: pipeline.ts     │ │ ┌─ Source ─▶ Tool ─▶ Target ─┐        │
│📁│ ┌─────────────────────────┐ │▮│ │  (Vue Flow, read-only v1)   │ [mini] │
│▶ │ │ definePipeline()        │ │ │ └────────────────────────────┘        │
│⚙ │ │  .from('md://…')        │ │ │                                       │
│  │ │  .use(translate)        │ │ │                                       │
│  │ └─────────────────────────┘ │ │                                       │
├──┴─────────────────────────────┴─┴───────────────────────────────────────┤
│ ● running  run 8f3a…  step 3/7  items 120   router $0.42        UTF-8  Ln 4 │ status bar
└────────────────────────────────────────────────────────────────────────────┘
 rail(48px)  editor pane (Monaco)   splitter  graph pane (Vue Flow)
```

Zones (names fixed, same wording in code and docs):

| Zone | Name | Content |
|---|---|---|
| top | **Toolbar** | title/breadcrumb left, run controls centre, editor actions right |
| under toolbar | **Workspace header** | layout mode (Editor / Split / Flow, `Alt+G` cycles), Explain / Arrange, and the editor actions + dirty/save status (save/format/find/problems/revert) |
| under toolbar | **Tab strip** | workspace tabs (§10.9); one strip per window |
| under tab strip | **Toast** | optional one-line message, same text/colours as §3 |
| left | **Sidebar** | activity rail + collapsible panel (§10.2) |
| centre-left | **Editor pane** | Monaco, pipeline module source |
| centre-right | **Graph pane** | Vue Flow view of the pipeline steps |
| middle | **Splitter** | draggable divider between editor and graph |
| bottom | **Status bar** | run state, step, counts, router cost, cursor position |

The §3 toast row sits just under the tab strip, above the panes; in the legacy §3 shell it stayed under the header.
Header tabs from §2 become **workspace tabs** (§10.9): each screen is one singleton view tab and the sidebar rail is
a shortcut that opens-or-focuses it. The sidebar panel lists documents
(pipelines, runs); clicking a row opens a document tab. Run detail is a document tab too. Default view on open:
Pipelines tab active, sidebar expanded, first pipeline loaded.

### 10.2 Sidebar

- Two states: **rail** (48 px, icons only, vertical line) and **expanded** (240 px, rail + panel with labels).
- Rail icons, fixed order top to bottom: Explorer, Info, Pipelines, Runs, Scripts, Router, Workers,
  Lab, Tools, Waypoints, Filters, Annotations, Vault, Skill, MCP; Settings pinned at the bottom.
  Lab sits immediately before Tools and is web-only (the TUI has no rail).
- The Explorer panel (`sidebar-explorer`, T419) is a lazy project file tree over `/api/fs/tree`: chevron
  expansion, name filter, keyboard nav (arrows + Enter), a `visible/total files` footer, and expanded paths
  persisted in `settings.ui.sidebar.explorer.expanded`. Opening a row emits a document tab: declared
  pipelines open `pipeline:<declared>`, `.mt/runs/<id>/logs/*` opens `run:<id>`, everything else opens the
  read-only `file:<path>` viewer tab (hash `#/file/<path>`).
- The Pipelines panel (`sidebar-pipelines`) is the project document tree. It combines the registered
  `PipelineInfo[]` rows with the `/api/fs/tree` folders, so `chapters/`, its subfolders (`normalized/`,
  `prepared/`, `ru/`, `schema/`, `book/`) and run artifacts are reachable without switching to Explorer.
  `pipelines` and `chapters` auto-expand; every other directory loads its depth-1 children on demand.
  Expanded paths persist per project in `localStorage['mt-pipelines-tree:<projectId>']` (default root
  uses `default`), capped at 200; a project switch drops cached children and restores that project's
  expansion. Filtering is flat and case-insensitive over the full path and basename. An active filter
  discovers matching children in unloaded folders by loading depth-1 listings sequentially for at most
  50 folders, shows a searching row while it walks, and notes `Filter stopped at 50 folders.` when the
  budget is reached. Discovery never expands a directory.
- The Lab panel (`sidebar-lab`, web-only) is a tool picker over the `GET /api/tools` catalogue:
  search by name, description, category or `usedBy`, and click a row to open-or-focus the
  `view:lab` tab with that tool preselected. The Lab screen itself has two modes, **Structure**
  (source, version, flags, categories, declared args, used-by pipelines) and **Flow** (the
  `GET /api/pipelines/explain?declared=` model flattened to rows with the tool's steps
  highlighted). It is read-only and never invokes a tool; T412 documents the screen.
- Rail click = `openTab({ id: 'view:<screen>' })` (§10.9): first click opens the tab, every later click only focuses
  it. The rail is navigation chrome, never a tab itself — every screen must also be reachable without the sidebar
  (TUI has none, deep links exist).
- Click the active icon or press `Ctrl+B` to toggle the panel; click another icon while collapsed = expand to that panel.
- Active icon = bright with a left accent bar; hover shows a tooltip with the screen name from §2.
- Width animates (`transition-[width] duration-200`); state lives in the shared `settings.ui.sidebar`
  (`{ collapsed, panel }`) documented in §10.9, mirrored to `localStorage['mt-ui-settings']` and `mt.json`.
  Below 768 px the sidebar is an overlay drawer, collapsed by default.
- Panel body = active route: the body always matches the screen the rail marks active (`activeRoute`; a `doc` tab
  keeps its owning screen, §10.9 rule 2).
- `sidebar.panel` is the boot default only: it fills the body while the route has no screen (tool tabs, stale doc
  ids). Persisting it from a rail click never changes the body of the current route (T467).
- a11y: toggle is a `<button aria-expanded aria-controls>`, rail is `role="tablist"` (`aria-orientation="vertical"`),
  icon buttons carry `aria-label` = screen name.

### 10.3 Toolbar

| Button | Label | Colour | Action |
|---|---|---|---|
| Run | `▶ Run` | green | `POST /api/runs/start` for the open pipeline |
| Pause / Resume | `⏸ Pause` / `▶ Resume` | yellow / green | same endpoints as §1; state decides |
| Stop | `■ Stop` | red, confirms first | `POST /api/runs/:id/stop`; checkpoints at the last finished step, keeps `.mt/runs/<id>`, run stays resumable (shipped) |
| Auto-layout | `Auto-layout` | neutral | re-run dagre on the graph (enabled in split/flow modes) |
| Save | `Save` + caret | neutral | write the editor buffer through `PUT /api/pipelines/source`; the caret opens the autosave menu |
| History | clock icon (`history-button`) | neutral | opens the project history drawer: Git tab (commits/diff/branches from the project repo, read-only) and Snapshots tab (`.history` store for projects without git). `Alt+H` toggles it. |

Labels are literal, same rule as §4. Buttons disabled (not hidden) when the state does not allow them.

**Project history.** A clock icon (`data-testid="history-button"`, `aria-label="Project history"`) sits immediately left of
the notification bell and opens the right drawer `HistoryDrawer.vue` (`Alt+H` toggles, `Escape` closes, `↑`/`↓` move the
list selection). The first open fetches `/api/history/status` and picks the default tab: **Git** (branch + ahead/behind +
dirty badge, commit list for the active pipeline's declared path, per-commit diff for that file) in a git project,
otherwise **Snapshots** (`.history` write events, diff against the previous event, restore with confirm + toast). Both
tabs share the `DiffView.vue` unified-hunk renderer. Requests are cached per drawer session and aborted on close; a
server without the `/api/history/*` endpoints (404) or with history off shows a single empty panel naming the reason —
expected unavailability is never a toast.

**Agent chat.** A chat icon (`data-testid="agent-chat-button"`) sits immediately right of the notification bell and
opens a right drawer (`AgentChatPanel.vue`) wired to `/api/agent/*`: one session per panel, prompts streaming
`AgentEvent`s over SSE, tool calls as inline cards, Stop while a turn runs. When the API answers 403
(`MT_AGENT_WEB` off) or 503 (no runtime) the drawer shows a hint instead of failing.

**Autosave.** The Save control is a split button. The caret menu stores
`settings.ui.editor.autosave` (`manual` default, `delay-5s`, `delay-60s`, `on-blur`, `on-success-run`) and
marks the active policy with `aria-checked`. `delay-*` debounces one write per quiet period, `on-blur`
writes when the window loses focus, and `on-success-run` saves after a run request is accepted. The
policy is durable UI state shared with `localStorage['mt-ui-settings']`; the toolbar only emits
`select-autosave`, App writes the store.

**Target rule.** Toolbar buttons act on the **active tab's** run or pipeline only — never on a row, node or selection
in another panel. A `view:` tab resolves the pipeline from its breadcrumb; a `run:` tab resolves the run from its
tab id. Hovering a row somewhere else does not retarget the toolbar.

Keys: `Ctrl+Enter` run, `Ctrl+S` save, `Ctrl+B` sidebar, `Ctrl+J` focus graph, `Ctrl+K Z` swap panes (optional).

### 10.4 Editor pane

- `monaco-editor` loaded lazily (`defineAsyncComponent` + dynamic `import()`); never in the initial chunk.
- Workers bundled in Vite via `vite-plugin-monaco-editor-esm` (only `editorWorkerService` + `typescript`); a missing
  worker is a build-time/CI failure, not a runtime surprise.
- Theme follows the page theme: `vs` when the document theme is light (the default), `vs-dark` when
  `html[data-theme='dark']`; the theme is read from the same source as the rest of the app (no separate editor
  setting in v1). Language `typescript`; type definitions of `@mt/core` DSL fed as extra lib so `definePipeline()`
  completes. Read from `GET /api/pipelines/source?declared=<declared>` (`declared` is a path with
  slashes, so it travels as a query parameter, never as one URL segment).
- Editor owns the source of truth; graph never writes back. Saves respect
  `settings.ui.editor.autosave`; the workspace-header actions and `Ctrl/Cmd+S` always save immediately. The old pane footer is gone.
- Run / Replay at the cursor live in the same header actions (`Ctrl/Cmd+Enter` runs, `Ctrl/Cmd+Shift+Enter`
  replays to the step). The line→step mapping is a pure helper (`panes/editor-run-actions.ts`) fed by
  `PipelineGraphNode.loc`; the VS Code extension reuses the same helper and handle commands.
- CodeLens rows: `▶ Run pipe`, `▶ Run step`, `⟲ Replay to here`, `? Explain to here`. A `definePipeline(` or
  `defineProcess(` line runs the whole runnable. `data-testid="editor-hints-toggle"` in the footer hides every row
  (`settings.ui.editor.showHints`, default on); the caret shortcuts keep working.
- `▶ Run step` on a tool opens the input sheet in its `form` phase before `POST /api/tools/run`; replay and the
  structural Run step open the run drawer with a skeleton while `POST /api/runs/start` is in flight.
- Target explain: the editor lens and the graph `Explain` action open the Explain drawer scoped to the clicked
  step (`GET /api/pipelines/explain?declared=…&pipeline=…&step=N`, see [webui](../webui.md)).
- The pane is only mounted on a `pipeline:` tab. Every other tab keeps the main pane full width in
  all three layout modes, so a `run:` / `router:` / `workers:` / `info` screen never shows the flow
  pane or a stale editor.

### 10.4b File viewer

The read-only `file:<path>` tab (`views/FileView.vue`) selects its modes from the file extension:

- Markdown renders through `MarkdownDocument` (YAML frontmatter as a collapsible `file-yaml-header`
  block, then `MarkdownLog`) and offers Rendered / Source modes.
- `MarkdownLog` renders this subset: `#`–`###` headings, paragraphs, unordered lists, fenced code,
  GFM pipe tables, blockquotes, thematic rules, `**bold**`, inline code and `[label](target)` links.
  An anchor renders only for `http:`, `https:`, `#` and relative targets. Source HTML stays escaped:
  the renderer never uses `v-html`.
- Chapter markdown (`chapters/{en,ru,normalized,prepared}/chapter<N>.md`) exposes two actions.
  **Compare** loads the EN/RU counterpart through `/api/fs/file`, opens `ChapterComparePane`, and
  keeps the two scroll positions proportional while **Sync scroll** is on. **Compare EN/RU** resolves
  the same counterpart and opens it in the workspace's second document pane
  (`rightTabId`, workspace §10.9 rule 10), so the main tab stays free for other documents. Both
  panes share the `lib/scroll-sync.ts` proportional helper; the workspace pane adds its own
  **Sync scroll** toggle in the pane header.
- JSON and JSONL offer Table / Tree / Pretty / Raw. Table is the default when the document carries
  a tabular section: a root array of objects, a known array (`terms`, `entities`, `chapters`, `toc`,
  `people`, ...), or an object map such as `chapter-map.json` / `titles.json`. Columns are sortable.
  Rows are fixed at 24 px and windowed through `lib/list-window.ts` with 6 rows of overscan. Only the
  visible slice reaches the DOM; before the first measurement the table renders at most 100 rows.
  Top and bottom spacer rows keep the full scroll height. The footer (`file-table-row-count`) shows
  the total row count. Sorting runs on the full dataset and is stable: equal keys keep document order.
- YAML, log, text and code files offer Source / Text. Monaco stays lazy-loaded.
- `GET /api/fs/file` returns one byte slice (`offset`, `limit`; 256 KiB default, 1 MiB cap). A
  truncated file shows **Load more** in the header; each click appends the next slice and keeps the
  current mode and scroll position. Accumulation stops at 2 MiB, then the header shows
  `full file exceeds 2 MiB`.

The viewer never writes. The top bar keeps the path, truncation marker and `read-only` label.

### 10.5 Graph pane (Vue Flow)

Library: `@vue-flow/core` + `@vue-flow/background`, `minimap`, `controls`. Import `@vue-flow/core/dist/style.css`
and the default theme once; override colours with the §5 palette.

- **Data**: nodes/edges come from the server, not from parsing TS in the browser. Pipelines are real modules (loops,
  helpers, conditionals), so static AST parsing is unreliable. Use `mt explain --json` shape served as
  `GET /api/pipelines/graph?declared=<declared>` →
  `{ declared, pipelines: { name, nodes: { id, kind, name, step, description?, cardinality?, uri?, retry?,
  onError?, concurrency?, cacheable?, idempotent?, parallel?, parallelNote?, loc?, branches?, container? }[],
  edges: { source, target }[] }[] }` (reuses the `explain` loader, runs no Runner). `description` and
  `cardinality` come from `ExplainedStep`; the policy fields exist only when the explanation carries them, so the
  wire shape stays backward-compatible. Nested scopes are not flattened on the wire: `fork` keeps `branches[]`
  (with `entry`/`exit` per child pipeline) and `subflow`/`batch` keeps `container` (child `nodes`/`edges`), so the
  pane can draw a fan-out and a padded group box without losing the parent chain. Every nested node is referenced
  by an edge or by its container entry/exit (no orphans).
- **Explain drawer** (`ExplainPanel.vue`): renders nested pipelines inline (indented, `explain-nested-<path>`) and a
  `parallel` badge (`explain-parallel-<path>-<index>`) on `.fork(a, b, …)` steps. The wire model is the untouched
  `mt explain --json` output (the badge reads `ExplainedStep.parallel`).
- **Process selector**: every pipeline in the declared runnable is returned — a plain pipeline yields one entry, a
  `defineProcess([...])` one per child, in declaration order. A process exposes a compact `<select>`
  (`data-testid="graph-pipeline-select"`) whose **first and default** option is `All pipelines (N)` (value
  `__all__`); single-pipeline files render without a selector. A reload keeps the current choice. Refresh is
  debounced (500 ms) after save, not per keystroke.
- **All pipelines (lanes)**: the aggregate is display-only, built in the browser: node ids get a `<pipeline>::`
  prefix, edges stay inside their pipeline, and each child is laid out by dagre then stacked in its own vertical
  lane with a read-only lane label (`type: "lane"`). Lanes are draggable-off; the graph stays read-only.
- **Node types** (custom node per step kind): `source`, `tool`, `flatMap`, `tap`, `subflow`, `fork`, `target`.
  Header = kind badge + name; body = key config (URI, batch size); right/left `Handle`s for edges.
- **Run state**: `data.state` maps to the §5 colours (border + dot). Live updates from the run's `/events` SSE
  mutate node data only (`updateNodeData`); positions never change on state updates.
- **Layout**: `dagre` (`rankdir: LR`), computed when step count or edges change or on `Auto-layout`; then
  `fitView({ padding: 0.2 })` after nodes are measured (`onNodesInitialized`). Cache positions per node id so edits
  that keep ids do not reshuffle.
- **Interaction v1**: pan, zoom, select; `nodesDraggable` on, `nodesConnectable` off, `elementsSelectable` on.
  Clicking a node opens the details panel (`data-testid="graph-details"`): kind badge, name, pipeline lane, step,
  description, URI, retry/on-error/concurrency/cacheable/idempotent when present. It stays open until another node
  click or the close button. Actions emit `run-pipeline` / `replay-pipeline` with
  `{ pipelineName?: string }` (`{}` for the aggregate All view, which means the whole process); the pane never calls
  the API itself. `Copy step` writes the node URI (or name) via `navigator.clipboard`. Selecting a node also reveals
  its call site in the editor (`editor.revealLineInCenter`) when `step.loc` is present.
- **Resize**: `ResizeObserver` on the pane, debounced 150 ms, then `fitView`. Container needs explicit height.
- Components: Background (dots), Controls (bottom-left), MiniMap (bottom-right, hidden under 1100 px).

### 10.5b Run detail

A run tab mirrors the pipeline workspace: Info / Split / Flow modes. The info side shows state,
duration, checkpoint tree, step timings, file chips for `logs/*.log`, the merged log tail and the
replay snapshot (`before`/`after` exchange). The flow side renders the read-only graph with per-node
run states; running nodes pulse and edges animate while the run is live. `run-detail-inspect` opens a
right drawer with the agent-readable run explain (same Markdown style as pipeline Explain), not an
inline toggle.

### 10.6 Splitter

`splitpanes` (Vue 3) for editor/graph, horizontal split, min 25 % each, default 45/55, size persisted in
`localStorage` key `mt-split`. Keyboard: focus splitter, `←`/`→` resize by 2 %, `Home`/`End` collapse a side.
Dragging must not trigger a graph re-layout; only `fitView` after drag ends (`@resized`).

### 10.7 Status bar

One line, left to right: state dot + `STATE` (§5 colour), run id (short), `step N/M`, `items N`, router cost today,
then right-aligned: connection (`● sse live` / `◐ polling` / `○ offline`, T441 tier), cursor `Ln, Col`. Empty state
text: `No run selected.`

The connection segment is a button (`data-testid="status-sse"`, `aria-haspopup="dialog"`, `aria-expanded`), not a
label. It opens the transport status modal (`StatusTransportModal.vue`, `data-testid="status-sse-modal"`), which
**teleports to `body`** — the footer is a flex child of the `h-screen overflow-hidden` root, so an in-place panel
would be clipped. Overlay `fixed inset-0 z-50`, panel `max-h-[min(24rem,80vh)]` with the only scroll inside
(`overflow-auto overscroll-contain`). Close on Escape, backdrop or the ✕ and return focus to the trigger; a page
that really scrolls gets a gutter-safe lock released on close, unmount and route change. Content: tier and why
(last error, retries, next upgrade attempt, last event time, browser online), `force sse` / `force poll` / `retry`,
then the active run's info, log tail and errors (T402). See [webui/live](../webui/live.md).

### 10.8 Delivery order

1. ~~Shell: workspace store (open-or-focus, preview, close, restore) + tab strip, toolbar, sidebar rail/expand, splitter,
   status bar; existing screens as view tabs (no Monaco/Flow yet).~~ **Delivered** (T266/T304/T305).
2. ~~Monaco editor pane, lazy-loaded, read-only source from API.~~ **Delivered** (T267).
3. ~~Graph API (`/graph`) + Vue Flow read-only render + dagre layout.~~ **Delivered** (T268/T269).
4. Run wiring: toolbar buttons, node run-state via SSE, status bar, stop endpoint. `planned` (T270).
5. Save/edit loop and node↔editor reveal; label tests per §8. `planned`.
6. **TUI parity (phase 3).** Views column + accordion (§10.9), Run detail panes (§10.10), toolbar actions bound to
   the §7 keys. `planned`.

Pitfalls: tab ids derived from the click instead of the target (duplicate tabs); `activeTab` state duplicated per
screen instead of one workspace store; Monaco worker config in production builds; `fitView` before nodes are measured; re-layout on every
change causing flicker; Vue Flow container without height renders nothing; shipping Monaco in the main bundle;
state persisted in `localStorage` must tolerate it being unavailable.

Reference docs: [Vue Flow guide](https://vueflow.dev/guide/) (getting started, nodes, `useVueFlow`, utils).
