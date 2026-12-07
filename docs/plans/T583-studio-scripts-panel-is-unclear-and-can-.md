# T583 — studio: Scripts panel is unclear and can hang on loading — fix or remove

## Keywords

Keywords: packages/components/src/shell/Sidebar.vue, packages/components/src/views/ScriptsView.vue, packages/components/src/lib/scripts-api.ts, packages/webui/server/routes/api/scripts, sidebar-scripts-panel, scripts-loading

## Goal

The `/mt/#/scripts` screen and `data-testid="sidebar-scripts-panel"` list `package.json`
scripts of the served project and can start them. The user sees only the loading state and
cannot tell what the panel is for.

Resolve this as remove-by-default. If `/api/scripts` cannot answer within a short timeout and
show an error, or if the panel has no operator need, remove the rail screen, the sidebar panel,
the view, and the script-run API. Keep the feature only if it gains a clear purpose, an error
state, and a working script run.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: -

## Steps

- [ ] Reproduce the stuck loading state and capture the `/api/scripts` response or timeout.
- [ ] Decide remove or fix; default to remove when the panel has no operator need.
- [ ] If removing, delete the rail entry, `ScriptsView`, the script-run API routes, and the
      related tests and docs links.
- [ ] If fixing, add a bounded fetch timeout, an explicit error/empty state, and a test for each.
- [ ] Run the focused component tests and typecheck.

## Done when

- Either `pnpm vitest:heavy packages/components/src/views/ScriptsView.test.ts` passes with the
  new loading/error behavior, or no `scripts` rail/view/API reference remains.
- `pnpm --filter=@mt/components run typecheck` exits 0.
<!-- provenance: row=662e7e699541 -->
