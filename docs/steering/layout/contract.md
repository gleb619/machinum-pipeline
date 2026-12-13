# Layout — the contract

> Part of [the layout contract](../layout.md).

## Status legend

| Status | Meaning |
|---|---|
| `shipped` | implemented in the current skin; the section describes reality |
| `planned` | specced here, not built yet |
| `API needed` | blocked on a backend/HTTP surface that does not exist |

Every top-level section states its status directly under the heading. A section status wins over the matrix.

## Implementation matrix

| Surface | Web (`webui`) | TUI | API | Owner |
|---|---|---|---|---|
| Pipelines list (§1–§4) | `shipped` | `shipped` | `shipped` (`/api/pipelines`) | `@mt/components`, `@mt/tui` |
| Runs list + Pause/Resume (§4) | `shipped` | `shipped` | `shipped` (`/api/runs`) | `@mt/components`, `@mt/tui` |
| Router panel (§4) | `shipped` | `shipped` | `shipped` (`/api/dashboard`, `/api/pool`, `/api/logs`) | `@mt/components`, `@mt/tui` |
| Workers (§2) | `shipped` | `planned` | `shipped` (`/api/workers`) | `@mt/components`, `@mt/tui` |
| Lab tool investigation (§2, §10.2) | `shipped` | — (web-only) | `shipped` (`/api/tools`, `/api/pipelines/explain`) | `@mt/components` |
| Run detail tab (§10.10) | `planned` | `planned` | `shipped` (`/api/runs/:id`, `/items`, `/events`) | `@mt/components`, `@mt/tui` |
| Studio shell: sidebar, toolbar, splitter, status bar (§10.1–§10.8) | `shipped` | `planned` (phase 3) | — | `@mt/components`, `@mt/tui` |
| Workspace tabs / accordion, deep links, restore (§10.9) | `shipped` | `planned` (phase 3) | — | `@mt/components`, `@mt/tui` |
| Stop run (§10.3) | `shipped` | `planned` | `shipped` (`/api/runs/:id/stop`) | `@mt/webui` |
| Save editor buffer (§10.3–§10.4) | `shipped` | — | `shipped` (`PUT /api/pipelines/source`) | `@mt/webui` |
| State colours / theme tokens (§5, [colors.md](../colors.md)) | `shipped` | `shipped` | — | `@mt/components` |

## 1. Data source

**Status: shipped.**

| What | Endpoint | Used by |
|---|---|---|
| Pipelines | `GET /api/pipelines` → `{ path, declared }[]` | Pipelines screen |
| Pipeline source | `GET /api/pipelines/source?declared=<declared>` → `{ declared, path, text }` (shipped, T268; `PUT` writes it back) | Editor pane (§10.4) |
| Pipeline graph | `GET /api/pipelines/graph?declared=<declared>` → `{ declared, pipelines }` (shipped, T268) | Graph pane (§10.5) |
| Runs | `GET /api/runs` → `{ id, state, started? }[]` | Runs screen |
| Start | `POST /api/runs/start` `{ pipeline: declared }` → `{ runId }` | `Run` button |
| Pause | `POST /api/runs/:id/pause` | `Pause` button |
| Resume | `POST /api/runs/:id/resume` | `Resume` button |
| Run detail | `GET /api/runs/:id`, `/items`, `/events` (SSE) | Run detail tab (§10.10, planned) |
| Workers | `GET /api/workers` → `{ id, name, tags, status, lastSeen, runs }[]` | Workers screen |
| Router cost | `GET /api/dashboard` | Router screen |
| Router pool | `GET /api/pool` | Router screen |
| Router logs | `GET /api/logs?limit=20` | Router screen |

TUI talks to the same HTTP API (via `mt serve`, local or `--detach`) — never imports `@mt/webui` or `@mt/core`
directly (import layers: [steering/structure.md](../structure.md)). Pause/resume 404 = "not live in this
process", show it as an error toast, not a crash.

## 2. Screens and names

**Status: shipped** (Run detail `planned`; Workers is web-only until the TUI builds it; Lab is
web-only, see the rule below).

Fixed names, fixed order. Same labels in both skins.

| # | Name | Content | Status |
|---|---|---|---|
| 1 | **Pipelines** | list of discovered pipelines | shipped |
| 2 | **Runs** | list of all runs + state | shipped |
| 3 | **Router** | cost totals, pool status, recent calls (same-origin built-in router) | shipped |
| 4 | **Run detail** | one run: metadata, steps, live events (§10.10) | planned |
| 5 | **Workers** | registered `mt worker` peers: name, tags, online/lost, mirrored runs | shipped (web), TUI planned |
| 6 | **Lab** | tool investigation: catalogue search, Structure facts, and the Flow of pipelines that run the tool | shipped (web only) |
| 7 | **Settings** | singleton theme/settings screen (`view:settings`, §10.9) | shipped (web) |

Rules:

- Title: `Mt — Pipeline Admin` (web `<title>` + h1; TUI header line).
- Sidebar order (and the order of tabs in a fresh workspace) is Pipelines, Runs, Router, Workers,
  Lab, then the registry screens (Tools … MCP); Settings is pinned at the rail bottom (§10.2 carries
  the full rail order). Default screen on
  open: **Pipelines**. Every screen is a singleton *view tab*; Run detail opens as a document tab, not a sidebar
  entry. Open order, not this list, orders the live tab strip — see §10.9.
- Lab is web-only: the TUI has no sidebar rail and no Lab screen. Web reaches it through the rail
  entry or the deep link `#/lab`.
- No extra top-level screens without adding a row here first.

## 3. Page skeleton

**Status: legacy-and-removed** — the §10 Studio shell replaced the header tab bar with the workspace tab strip
(§10.9); this section stays as the historical spec of the old shell. The toast row moves with them: it sat under
the header here, it sits under the tab strip in §10.1.

```text
┌──────────────────────────────────────────────────────────────┐
│ Mt — Pipeline Admin         [Pipelines]  [Runs]  [Router]    │  header: title left, tabs right
├──────────────────────────────────────────────────────────────┤
│ ✓ Run started: <runId>                                    ×  │  toast row (only when set)
├──────────────────────────────────────────────────────────────┤
│ <declared>                                         [▶ Run]   │  list rows (body)
│ <path> (dim)                                                 │
│ ...                                                          │
└──────────────────────────────────────────────────────────────┘
  TUI only: footer key-hint bar (§7)
```

Zones, top to bottom, identical in both skins:

1. **Header** — title left, tab switcher right. Active tab = bright/bold; inactive = blue link colour. The tab
   switcher is legacy-and-removed (replaced by the §10.9 workspace tab strip); §10.9 owns the tab model.
2. **Toast** — one row under the header, only when a message exists; dismiss with `×` (web click, TUI `Esc`).
   Success = green; message starting `Error` = red. One toast at a time; a new action clears the old one.
3. **Body** — scrollable list for the active screen.
4. **Footer** (TUI only) — key hints. Web has no footer.

Width: web content column max `max-w-4xl` centered, `px-4 py-8`. TUI uses full terminal width, 1-col padding.

## 4. Rows

**Status: shipped.**

Every list row has the same anatomy: **identity block on the left, actions on the right**.

### Pipeline row

- Left: `declared` (monospace, primary text) over `path` (dim, truncated).
- Right: `▶ Run` button (green).

### Router panel

- Token field: `Router token` (password input); stored in `sessionStorage` under `mt-router-token`, header-only, never in the URL.
- Cards: `Today`, `Month`, `Daily budget`; each shows USD cost and calls/remaining.
- Pool block: `Pool`, mock badge `MOCK`, active/total keys, rate-limited/blocked counts, upstream names.
- Log block: `Recent calls`; rows show model, optional client, time, tokens and cost.

### Run row

- Left: `id` (monospace) + `STATE` badge (uppercase, state colour) on one line; `started` (dim) below if present.
- Right (state-dependent, at most one button):
  - `running` → `Pause` (yellow)
  - `paused` → `Resume` (green)
  - `done` / `failed` / other → no button

Button labels are literal words: `Run`, `Pause`, `Resume` (and `Stop`). The glyph is a decorative 16×16 inline
SVG from `shell/icons.ts`, never text; hotkeys live in `HOTKEYS` and reach the button as
`title`/`aria-keyshortcuts`/`data-tooltip`. `shell/keymap.ts` matches `event.code`; holding Alt sets
`html.show-hotkeys` so every `[data-tooltip]` control shows its bubble. Do not rename, reorder or move them to the
left. Buttons stay at the row's right edge.

## 5. State colours

**Status: shipped.**

One mapping, both skins (`stateColor()` and `workerStatusColor()` in `src/lib/contract.ts`). Values here are semantic tokens; concrete colour, shadow and
theme definitions live in [colors.md](../colors.md).

| State | Web (Tailwind) | TUI (ANSI) |
|---|---|---|
| `running` | `text-green-400` | green |
| `paused` | `text-yellow-400` | yellow |
| `done` | `text-blue-400` | blue |
| `failed` | `text-red-400` | red |
| other (`pending`, …) | `text-gray-600` | dim gray |
| worker `online` | `text-green-400` | green |
| worker `lost` | `text-red-400` | red |

Palette (web base): page `bg-gray-50 text-gray-900`; surface `bg-gray-100`; row `border-gray-300 bg-gray-100/70`,
hover `border-gray-400`; dim text `text-gray-500`; muted `text-gray-600`; link `text-blue-400`. TUI maps to the
nearest 16-colour ANSI; no truecolour required.

**Light is the default theme.** Dark flips the token values behind the same classes via `html[data-theme='dark']` —
no `dark:` variants, no second class string. Concrete values, SCSS functions and the shadow scale live in
[colors.md](../colors.md); the VS Code host is the exception and follows `--vscode-*` (§11.1). Live preview:
[colors-preview.html](../colors-preview.html).

Button colours: green = start/resume, yellow = pause. Red is reserved for errors/failed and the one destructive
action, **Stop**: it is red, last in the run group, and confirms before it checkpoints the run.

## 6. Empty, loading, error

**Status: shipped.**

Same text in both skins.

| Case | Text |
|---|---|
| Pipelines loading | `Loading pipelines...` (dim, pulse/spinner) |
| Pipelines error | `<message>` + `Retry` link (red) |
| No pipelines | `No pipelines registered.` |
| No runs | `No runs yet. Start one from the Pipelines tab.` (`Pipelines` is a link/jump) |
| Router loading | `Loading router status...` (dim, pulse/spinner) |
| Router error | `<message>` + `Retry` link (red); 401 => `Router token required or invalid` |
| No router calls | `No router calls logged today.` |
| Workers loading | `Loading workers...` (dim, pulse/spinner) |
| Workers error | `<message>` + `Retry` link (red) |
| No workers | `No workers registered.` |
| Action OK | `Run started: <runId>` · `Run <id> paused` · `Run <id> resumed` |
| Action fail | `Error: <message>` |

Runs fetch fails silently (list stays as is) — see T196 for refresh behaviour. Web refreshes from the live feed
(`api/live/*`, T441) rather than a timer; the timer cadence (3s active, 30s idle) is the fallback used only when the
transport reports `offline`. The TUI keeps the timer. Web stops it when the Runs view unmounts and while
`document.hidden`, and restarts it on the next `visibilitychange`.

## 7. Interaction mapping

**Status: shipped** (browser-safe tab keys and the Studio chords are `planned`).

Web = mouse first. TUI = keyboard first. Keys are per host: a browser owns its chrome, the VS Code host owns its tab
controls, the TUI owns the terminal. Every action has one fixed key per host; a host may drop a shortcut it cannot
bind (hide it or show it disabled), never rebind it to a different action.

Browser-reserved keys (`Ctrl+W`, `Ctrl+Tab`, `Ctrl+1…9`, `Ctrl+P`, `Alt+…`) must never appear in the web column. Tab
actions on web use the `g` chord or the `Ctrl+K` chord; both are unclaimed in current browsers.

| Action | Web (plain browser) | VS Code webview | TUI key |
|---|---|---|---|
| Open/focus screen tab | `g` then `p` Pipelines · `r` Runs · `t` Router · `w` Workers | native editor/tab controls (host-owned) | `1` Pipelines · `2` Runs · `3` Router · `4` Workers |
| Cycle open tabs | `Ctrl+K` `N` / `Ctrl+K` `P` | host-owned | `Tab` / `Shift+Tab` |
| Close tab | `×` only | host-owned | `x` / `Ctrl+W` |
| Quick open | `Ctrl+K` `O` | host-owned (`Ctrl+P` belongs to the editor) | `Ctrl+P` |
| Move selection | hover | hover | `↑`/`↓` or `k`/`j` |
| Run selected pipeline | `▶ Run` | `▶ Run` | `r` or `Enter` |
| Pause selected run | `⏸ Pause` | `⏸ Pause` | `p` |
| Resume selected run | `▶ Resume` | `▶ Resume` | `p` (toggle: same key, state decides) |
| Retry failed load | `Retry` link | `Retry` link | `R` |
| Dismiss toast | `×` | `×` | `Esc` |
| Open run detail | click row | click row | `Enter` on a run |
| Back | browser back | host back | `Esc` / `Backspace` |
| Quit | close tab | close window | `q` / `Ctrl+C` |

The `g` chord is prefix-based: `g` arms navigation for 1 s, the next key picks the screen, anything else cancels.
VS Code rows are deliberately "host-owned": the webview never promises a shortcut it does not implement.

TUI footer shows the keys valid for the current screen, e.g. `1 Pipelines  2 Runs  3 Router  ↑↓ select  r run  q quit`.
Keys never change meaning between screens: `Esc` always backs out one level.

## 8. Implementation notes

**Status: shipped.**

- Webui: Vue 3 SFC + Tailwind 3 (`packages/components/`). Reuse the class strings in §5 verbatim; theme tokens come
  from [colors.md](../colors.md) via the Tailwind config, not from per-component colours.
- TUI: `@mt/tui` (`packages/tui/`, skeleton — no screens yet). Build the screens with OpenTUI + **SolidJS** (`@opentui/solid`; never React) via the
  OpenTUI skill (`opentui`); the package fetches the API over HTTP only (no `@mt/*` imports).
- Share, don't copy: pure helpers (state → colour name, labels, toast text) should live in one tiny module both
  skins can import once the TUI exists; until then the tables above are the contract.
- Add a test per skin that asserts the labels from §4/§6 (button text, empty/error strings) so drift fails CI.

## 9. Change checklist

**Status: applies to both skins** (`shipped` and `planned` work alike).

1. Change screen/button/label/colour/navigation → edit this file first (§10.9 for tabs/accordion/sidebar).
2. Update webui **and** TUI (or open a kanban row for the skin not yet built).
3. Update [guiding/uc.md](../../guiding/uc.md) if a user-visible capability changes.
4. `pnpm lint && pnpm typecheck`.
