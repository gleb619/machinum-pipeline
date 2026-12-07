# T588 — studio: registry sidebar panels keep stale rows, hide failures, and need a usable 240 px layout

## Keywords

Keywords: Sidebar.vue, SidebarRegistryPanel.vue, registry-panels.ts, registry panel key, warnings, 240px, scroll owner

## Goal

One `SidebarRegistryPanel` instance is reused for Tools, Waypoints, Filters, Annotations and Vault.
It loads only in `onMounted`, so switching Tools to Waypoints keeps the old rows. This explains the
repeated "empty panel" reports.

The panel also drops tools/filters/vault warnings, shows vague empty causes, and nests a scrolling
list inside a scrolling sidebar. Fix the correctness and make the compact layout usable.

The fake combined Annotations list is not part of this task; T589 owns the real annotation
registry.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 23m30s

## Steps

- [ ] Add `:key="registryPanel.kind"` to the registry panel in Sidebar; do not add a Vue watch.
- [ ] Add a test that mounts one Sidebar, switches Tools to Waypoints to Filters, and asserts fresh rows per kind.
- [ ] Store and render registry warnings; explain no `mt.json`, no declared pipelines, empty waypoint table and missing `@mt/filters` separately.
- [ ] Use one scroll owner: fixed header/search, `flex-1` list, sticky Open button.
- [ ] Show useful row detail: waypoint example, tool version/arg count, filter example; keep full text in `title` and `aria-label`.
- [ ] Add per-row handoff to the full screen; for Lab pass the selected tool name.
- [ ] Make App sidebar tests mock every registry API and assert rendered rows, not only panel existence.

## Done when

- Switching kinds on one wrapper always shows the new endpoint's rows.
- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/shell/Sidebar.test.ts src/shell/Sidebar.registry.test.ts src/shell/SidebarRegistryPanel.test.ts src/App.sidebar.test.ts` exits 0.
- `pnpm lint:vue-watch`, Biome and `pnpm --filter=@mt/components run typecheck` exit 0.
- A fresh `pnpm build` bundle contains the new panel code; report build freshness.
<!-- provenance: row=d856a160f5f3 -->
