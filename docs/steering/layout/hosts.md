# Layout — run detail and hosts

> Part of [the layout contract](../layout.md).

## Run detail and hosts

### 10.10 Run detail tab

**Status: planned** (API shipped).

One `run:<id>` document tab per run, opened from the Runs list or a deep link (§10.9), never from the sidebar. Title
is `run <short id>`; all skins show the §5 state badge (uppercase `STATE`, state colour) on the tab.

Web layout:

```text
┌ run 8f3a · RUNNING ───────────────────────────────────────────── [⏸ Pause] ┐
│ run 8f3a…  pipeline books.ts  started 12:04  duration 3m 12s     [copy]    │
├─────────────────────────────────────┬──────────────────────────────────────┤
│ STEPS                               │ EVENTS                               │
│ ✓ parse      tool  1.2s    0 t      │ 12:04:11 INFO  started               │
│ ✓ translate  tool  2.8s  810 t      │ 12:04:13 INFO  step-done parse       │
│ • validate   tool  —                │ 12:04:15 WARN  retry 2/3             │
│ in 120 · out 118                    │                level ALL   /   f     │
├─────────────────────────────────────┴──────────────────────────────────────┤
│ item inspector · validate: in 2 · out 0 · first/last item                  │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Header**: run id with a copy button, state badge, pipeline name, started time, duration, `Pause` / `Resume`
  (`Stop` only when §10.3's endpoint lands). No back arrow: closing the tab is the back action.
- **Step timeline (left)**: one row per step — state icon, step id, kind, state, duration, tokens/cost, items in/out.
  Rows come from `GET /api/runs/:id` (checkpoint tree); events patch state and counts in place, never reorder rows.
  Selecting a row highlights it and drives the inspector.
- **Event log (right)**: live append-only view. Level filter (`ALL`/`DEBUG`/`INFO`/`WARN`/`ERROR`), text search
  activated with `/`, follow-tail toggled with `f`, and pause-on-scroll (scrolling up unfollows; `f` or returning to
  the bottom resumes). Strip ANSI escapes for display, pretty-print JSON event payloads, keep the raw line available
  via copy. The log is the `events.jsonl` stream, not console output.
- **Item inspector**: the selected step's items in/out, first/last item links, and a paginated list from
  `GET /api/runs/:id/items` filtered by step. Collapsed until a step is selected.
- **Data**: `GET /api/runs/:id`, `GET /api/runs/:id/items`, `GET /api/runs/:id/events` (SSE with `Last-Event-ID`
  reconnect). Exactly one subscription per open tab; closing the tab drops it (§10.9 rule 7).
- **TUI**: the same two panes as stacked accordion sections `Steps` and `Events` — never side by side. Keys: `/`
  filter, `f` follow, `Enter` select step, `Esc` back to the accordion header, `↑`/`↓` move inside the focused
  section. The item inspector is a third collapsed section opened with `Enter` on a step.
- Empty/loading/error strings reuse §6; a failed stream keeps the last good event list and shows the error row.

## 11. Hosts: web and VS Code (shared components)

**Status: partly shipped.** §11.4 steps 1 and 2 are in place: `HostAdapter`, `http-host.ts`,
`mock-host.ts`, `vscode-host.ts`, typed messages and the `dist-webview/` build target exist. Steps 3 and 4
(VS Code graph panel, Activity Bar views, status bar) are planned.

`packages/components/` is the single UI source. Three packages, one contract:

| Package | Role |
|---|---|
| `packages/components` | Vue 3 components + a host-adapter interface; built twice: web bundle (served by `packages/webui`) and webview bundle (consumed by `packages/vscode`) |
| `packages/webui` | Web host: serves the bundle, `/api/*`, SSE; adapter = HTTP |
| `packages/vscode` | VS Code host: webview provider + native editor; adapter = `postMessage` bridge |

### 11.1 Rules

- Components are **host-agnostic**: no `fetch`, no `window.location`, no `acquireVsCodeApi()` inside a component. They
  take props, emit events and call a `HostAdapter` obtained via `provide`/`inject` (`useHost()`).
- `HostAdapter` (TS interface, one file in `packages/components/src/host/`): `listPipelines`, `getSource`, `getGraph`,
  `startRun`, `pauseRun`, `resumeRun`, `stopRun`, `subscribeEvents(runId, cb)`, `revealLine(file, line)`, `notify(msg)`.
  Implementations: `http-host.ts` (web: `/api/*` + SSE) and `vscode-host.ts` (webview: `postMessage` request/response
  with correlation ids). A `mock-host.ts` backs tests and Vite dev.
- Shared components use the Tailwind theme and class contract from §5 / [colors.md](../colors.md); no component
  hard-codes a raw colour or shadow. In the webview the VS Code host maps the same CSS colour variables to
  `--vscode-*` so light/dark/high-contrast follow the editor theme. Tailwind itself is shared; only the token values
  differ per host.
- Labels, colours and states (§4–§6) are identical in both hosts; label tests run against the shared components once.

### 11.2 What differs per host

| Concern | Web (`webui`) | VS Code (`vscode`) |
|---|---|---|
| Editor pane | Monaco (§10.4), lazy | **native VS Code text editor** on the real `.ts` file; no Monaco in the webview |
| Graph pane | Vue Flow in the right split | Vue Flow in a webview panel opened beside the editor (`ViewColumn.Beside`) |
| Sidebar / rail | §10.2 component | native Activity Bar view container `Mt` (tree views: Pipelines, Runs); webview only for Router/Workers/Run detail |
| Toolbar | §10.3 component | editor title buttons + code lens (`▶ Run pipeline`) + command palette; graph webview keeps its own mini toolbar (`Auto-layout`) |
| Status bar | §10.7 component | `StatusBarItem` (state, step N/M) |
| Data | `mt serve` over HTTP | `mt explain --json` / `mt run` via the `mt` CLI in the workspace; optional `mt serve` URL setting for runs/SSE |
| Graph refresh | after Save API call | on document save (`onDidSaveTextDocument`, debounced 500 ms) and on active-editor change |
| Node select | reveal line in Monaco | `showTextDocument` + `revealRange` using `step.loc` |

### 11.3 Webview requirements

- Bundle: `vite build --mode webview` → `packages/components/dist-webview/` (single JS + CSS, no external CDN, no
  remote fonts, no Monaco). `packages/vscode` copies it into `media/` at package time (`vsce package`); it does **not**
  import `@mt/*` at runtime.
- Content-Security-Policy with a nonce, `webview.asWebviewUri` for assets, `localResourceRoots` = `media/` only.
- State survives hide/show: `retainContextWhenHidden` is off; persist view state with `vscode.getState()` (graph
  viewport, selected node) instead.
- Message protocol typed in one shared file (`packages/components/src/host/messages.ts`); the extension copies/relays it,
  never untyped payloads (same rule as the Chrome extension).
- Remote/untrusted workspaces: graph via `mt explain` executes the pipeline module top level. Ask workspace trust
  (`capabilities.untrustedWorkspaces: { supported: false }` or a prompt) before running it.

### 11.4 Delivery order (hosts)

1. Extract `HostAdapter` + `http-host.ts` in `packages/components`; web keeps working unchanged.
2. Webview build target + `vscode-host.ts` + typed messages.
3. VS Code: `GraphPanel` opened from a code lens (`Show graph`), fed by `mt explain --json`, node select reveals line.
4. VS Code: Activity Bar tree views + status bar + run controls (needs `mt serve` URL or CLI run).
