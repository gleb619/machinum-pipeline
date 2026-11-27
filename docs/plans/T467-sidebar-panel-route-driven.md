# T467 — refactor(studio): sidebar body follows activeRoute; panel is boot default only

## Keywords


Keywords: App.vue, Sidebar.vue, activeRoute, railActive, syncSidebarPanel, uiStore.hydrate, sidebar.panel, packages/components/src/shell/Sidebar.vue

## Goal

S1 (policy §Migration S1): remove `watch(activeRoute) → uiStore.set({sidebar.panel})` and the
`hydrate().then(syncSidebarPanel)` patch from `App.vue`. `Sidebar.vue` renders its body from the
route-derived screen (`railActive`) and treats the persisted `sidebar.panel` as the boot default
for a null route only. Regression guard: the T438 App test added on 1f883a4.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] `Sidebar.vue` computes the panel body from `railActive` (falls back to `props.panel` when
      the route is null); `panelTitle` and the pipelines/runs/lab/registry sections switch on it.
- [ ] `App.vue` deletes `syncSidebarPanel`, the `watch(activeRoute)` and the hydrate `.then`;
      `onSelectPanel` either goes away or only persists a boot default without affecting the body.
- [ ] App/Sidebar tests cover: cold load `#/pipelines` with a persisted `runs` panel; run tab →
      back to pipelines; registry screen; null route (tool tab) uses the persisted panel.

## Done when

- `grep -n "watch(" packages/components/src/App.vue` shows no `activeRoute` watcher and the
  sidebar body always matches the rail's `aria-selected` screen.
- `pnpm --filter=@mt/components exec vitest run src/App.test.ts src/shell/Sidebar.test.ts` green.
<!-- provenance: row=f0be347b4948 -->
