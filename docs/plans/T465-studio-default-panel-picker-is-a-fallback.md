# T465 — studio Settings: the "Default panel" picker is a fallback, not a default

Status: **Planned**. UI text fix in `@mt/components`; no behaviour change.

## Keywords

Keywords: SettingsView.vue,ui-settings.ts,Sidebar.vue,sidebar.panel,activeRoute,packages/components/src/views/SettingsView.vue,packages/components/src/lib/ui-settings.ts,packages/components/src/shell/Sidebar.vue

## Goal

The Settings screen must describe the sidebar panel picker the way the shell behaves: it fills the
panel body only while the open screen has no panel of its own. The label, the hint and the code
comments must not promise a "default panel" the shell never uses.

## Verified facts

- `packages/components/src/shell/Sidebar.vue:70`:
  `railActive = props.activeRoute ?? props.activeView ?? (props.activeDoc ? 'pipelines' : null)`.
- `packages/components/src/shell/Sidebar.vue:78`: `panelBody = railActive.value ?? props.panel`. The
  comment above it (`:75`) states that the persisted `panel` is a boot default only: it fills the body
  while the route has no screen (tool tabs, stale doc ids).
- So the row premise "overridden on every boot/navigation" is wrong: with a tool tab open (no route
  screen) the persisted panel is still the body. The picker is not dead, it is mislabelled.
- The same contract is written down in `docs/steering/layout/studio.md:83` ("Panel body = active
  route") and `:85` ("`sidebar.panel` is the boot default only"), and in
  `docs/steering/layout/workspace.md:49`.
- `packages/components/src/views/SettingsView.vue:451` labels the select "Default panel" with no
  explanation. Its value is `props.settings.sidebar.panel` (`:79`), its handler is `onPanelChange`
  (`:150`), its `data-testid` is `settings-sidebar-panel` (`:453`).
- `packages/components/src/lib/ui-settings.ts:70` declares `panel: ViewName | null` with no comment.
  The default is `'pipelines'` (`:150`).
- Tests exist: `packages/components/src/views/SettingsView.test.ts` (picker value and options) and
  `packages/components/src/shell/Sidebar.test.ts` (the panel body).

## Steps

- [ ] In `SettingsView.vue` relabel the picker to "Fallback panel" and add a one-line hint under the
  select: "Used while the open screen has no panel of its own (a tool tab or a stale document tab)."
  Keep the `data-testid="settings-sidebar-panel"`, the option list and the change handler as they are.
- [ ] In `ui-settings.ts` document `UiSidebar.panel` as the fallback panel body and say in one line
  when it applies (no active route screen).
- [ ] In `SettingsView.test.ts` assert the new label and the hint text, so the wording cannot drift
  back to "Default panel".
- [ ] In `Sidebar.test.ts` assert the fallback contract: with an active route the route screen wins,
  without one the persisted panel fills the body. Add only the case that is missing.
- [ ] Run the gates: `pnpm --filter=@mt/components exec vitest run src/views/SettingsView.test.ts src/shell/Sidebar.test.ts`, `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Remove the picker and the `sidebar.panel` setting | The setting still decides the panel body for a tool tab. Removing it changes the behaviour and the persisted schema. |
| Make the shell ignore `sidebar.panel` entirely | The route already wins; the fallback is the documented contract (`layout/studio.md:85`). |
| Keep the headline "Default panel" and add only the hint | The word "Default" is the misleading part; the hint cannot repair the headline. |

## Done when

- `pnpm --filter=@mt/components exec vitest run src/views/SettingsView.test.ts src/shell/Sidebar.test.ts` exits 0.
- The Settings screen shows the fallback wording; the picker's `data-testid`, option list and emitted
  patch are unchanged.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 8m58s
<!-- provenance: row=63cf119b90fe -->
