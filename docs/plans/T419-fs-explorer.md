# T419 — webui: project file explorer in the sidebar

## Keywords

Keywords: webui, sidebar, explorer, fs, treeview, chapters, pipelines, logs, mt

## Goal

A VS Code-style file tree in the sidebar so the user can browse and open the project without
leaving the studio: `chapters/`, `pipelines/`, `books/`, `jsonl/`, `docs/`, `.mt/runs/*/logs/`,
plus any project file. Read-only first (open in a tab); editing comes with the editor work.

## Time

Planned: 4h
Estimated: 4h

## Steps

- [ ] API: `GET /api/fs/tree?path=` (lazy children, depth 1) and `GET /api/fs/file?path=` under the
      project root. Reject traversal, absolute paths, `.env*`, vault/secret files, `.git`,
      `node_modules`, `.pnpm-store`; cap entries and bytes; 403/404 with clear messages.
- [ ] Sidebar: `sidebar-explorer` rail entry + panel with a tree view (chevrons, indent guides,
      file/folder icons, lazy expansion, search/filter, keyboard nav). Persist expanded paths in
      `ui.sidebar.explorer` (same `ui-settings` mechanism).
- [ ] Open files in a read-only tab (`file:<path>`) with syntax highlighting; pipeline files open in
      the existing pipeline tab instead. Logs open the log viewer.
- [ ] Footer with visible/total file counts, matching the Pipelines/Runs panels.
- [ ] Guard: never list or read secrets files (`.env*`, `*.key`, vault stores) even if requested.
- [ ] Tests: traversal rejection, secret deny-list, lazy tree rendering, filter, open-file event.

## Done when

- The Explorer lists the project tree, opens a chapter/pipeline/log in a tab, and denies secrets
  and path traversal.
