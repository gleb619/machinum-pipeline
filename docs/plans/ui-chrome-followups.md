# UI chrome follow-ups: registries, projects, tabs, inspect/install

Status: approved by the user request of 2026-11-25 (implemented in the same change).

## Goal

Finish the admin-UI chrome that the earlier workspace-modes slice left as placeholders:
registry screens, a project selector, a settings screen, a richer tab strip and
run-inspection/install actions from the workspace header.

## Public API additions

| Route | Purpose |
| --- | --- |
| `GET /api/projects` | Discover sibling projects (directories with `mt.json` under the parent of the serve root) plus the current one. |
| `GET /api/runs/:id/inspect` | JSON form of `mt inspect <runId>`: state summary, checkpoint tree, tail of `run.log`, dead letters. |
| `POST /api/install` | Run `mt.json -> scripts.install` through the same lifecycle helper as `mt install`. |

### Project selection

The selected project is optional and appears in the URL path before the fragment:

```text
/mt/p/<projectId>/#/pipelines
```

The SPA reads the id from `location.pathname`, mirrors it into every request as the
`x-mt-project` header, and a Nitro middleware maps the id to
`<parent-of-serve-root>/<projectId>` after validating it with `isValidProjectId`.
Without the segment (or with the current project id) the request keeps `MT_PROJECT_ROOT`.
Selecting another project reloads the SPA at the new path so every store refetches.

## UI additions

- Header: **Inspect** and **Install** buttons before **Explain**. Inspect needs a `run:` tab,
  Install needs `scripts.install` in the effective config.
- Sidebar rail: registry stubs (Tools, Waypoints, Filters, Vault, Skill, MCP) with stub screens
  that point at their kanban tasks. Real screens are future work (T376-T381).
- Toolbar: wordmark `mt` and a project selector hidden unless `/api/projects` returns more than
  one project; document title `Machinum Translate`.
- Settings view: mode, split ratio, autosave policy, sidebar defaults and a reset action, all
  through the existing `settings.ui` document.
- Tab strip: per-view icons matching the sidebar, drag-and-drop reorder, a menu with
  close-others / close-to-left / close-to-right / close-all, and a dirty marker that feeds a
  `beforeunload` guard.

## Non-goals

- Registry CRUD screens (stub only; tracked as T376-T381).
- Run-detail, router and worker detail screens (stubs stay).
- Real-time multi-project switching without a reload.
