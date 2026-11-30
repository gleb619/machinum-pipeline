# T399 — webui: SPA navigation without full reloads

## Keywords

Keywords: webui, pwa, offline, spa, status bar

## Goal

Remove the last full-page reloads: switching projects and opening deep links must update history and refetch stores in place.

## Time

Planned: 1h
Estimated: 21m11s

## Steps

- [x] Replace `navigateToProject` (`location.assign`) with `history.pushState` + project-context change + targeted refetch.
- [x] Make project context reactive (`x-mt-project` header source) instead of read once at boot.
- [x] Refetch pipelines/runs/settings/editor state on project change and prune tabs that do not exist in the new project.
- [x] Add Playwright coverage: switch project, back/forward, no document reload.

## Done when

- Project switch and back/forward keep the same document (no `load` event) and render the new project data.
<!-- provenance: row=31e35ef7e52d -->
