# T455 — feat(studio): history drawer — Git and Snapshots tabs with diff renderer

## Keywords

Keywords: studio, history, drawer, diff, components, packages/components/src/components/HistoryDrawer.vue

## Goal

Replace the T452 stub bodies in `HistoryDrawer.vue` with the real UI over the T452 (git) and T454
(snapshot) endpoints. The trigger button, the drawer shell, tabs, Escape handling and the task-id
badges already ship as the stub; this task fills the panels.

## Time

Planned: 6h
Estimated: 1h30m

## Spec

### Shell (already shipped)

- `history-button` sits immediately left of `notifications-button` in the toolbar's right cluster,
  clock icon, `aria-label="Project history"`, `data-tooltip="Project history"`.
- Right drawer 380–420 px (`history-drawer`), backdrop, header with close (`history-drawer-close`),
  tabs `history-tab-git` / `history-tab-snapshots`, Escape closes, no focus trap (matches the agent
  drawer). No network request until the drawer opens.

### Data flow

- On first open: `GET /api/history/status` → pick the default tab (`mode === 'git'` → Git, otherwise
  Snapshots); both unavailable → one empty panel naming the reason.
- Git tab: commits keyed by the active tab's `declared` path (fall back to the whole repo when the
  active tab is not a pipeline). Selecting a commit loads `/api/history/diff` for the active file.
- Snapshots tab: events for the active `declared` path; selecting one loads the diff against the
  previous event; "current file" compares against the editor buffer's last saved content.
- Requests are cached per drawer session; switching tabs does not refetch. Cancellation on close.

### Components

- `HistoryDrawer.vue` — tabs, status header, lists, empty/error states.
- `DiffView.vue` — unified hunk renderer shared by both tabs (and reusable by run/replay diffs later):
  `+`/`-`/space gutters, line numbers, monospace, horizontal scroll inside the panel, byte/line cap
  banner when `truncated`.
- Tab strip uses the same control styling as the sidebar rail and tabstrip, not a second design language.

### States to cover

| State | Rendering |
|---|---|
| git available | branch + ahead/behind + dirty badge, commit list |
| not a repo, snapshots available | Git tab explains the fallback; Snapshots tab active |
| neither available | single empty panel + reason (`MT_HISTORY=off`, no git, no snapshots yet) |
| no commits / unborn HEAD | "No commits yet" |
| file untouched by commit | "This commit does not touch this file" |
| binary / too large | explicit message, diff not attempted |
| load error | inline error row with retry; never a red toast for an expected 404 |

### Keyboard / a11y

- `Alt+H` toggles the drawer (registered in `HOTKEYS`, hidden while Alt is not held like other hints).
- `Escape` closes; `↑`/`↓` move the list selection; the drawer is `role="dialog" aria-modal="false"`.
- Restore (T454) opens a confirm dialog and reports the new snapshot id in a toast.

### Tests

- Component: tab switching, default-tab selection per availability, empty states, diff hunk classes,
  Escape/backdrop close, no fetch before open, fetch cancellation on close.
- Keep `data-testid` coverage stable: `history-drawer`, `history-tab-*`, `history-commits`,
  `history-commit-<sha>`, `history-diff`, `history-branches`, `history-snapshots`,
  `history-snapshot-<id>`, `history-empty`, `history-error`.

## Steps

- [ ] `lib/history-api.ts` typed client for both endpoint families (ETag-aware, abortable).
- [ ] `HistoryDrawer.vue` panels + `DiffView.vue`; delete the stub badges for the filled tabs.
- [ ] `Alt+H` hotkey in `lib/contract` + `HotkeyHost` wiring.
- [ ] Component tests listed above; keep the stub tests for the unavailable branch.
- [ ] Update `docs/steering/layout/studio.md` §10.3 and the TUI docs once a TUI view exists.

## Done when

- In a git project the drawer lists commits for the active pipeline and renders its diff.
- In a non-git project the Snapshots tab lists writes made from the studio and renders their diff.
- With both features off the drawer shows one explicit empty state and no console errors.
- `pnpm --filter=@mt/components test` and typecheck green; no network call before the first open.
<!-- provenance: row=7b650474054e -->
