# T584 — studio: workspace-level dual document pane for EN/RU chapter compare

## Keywords

Keywords: packages/components/src/App.vue, packages/components/src/workspace, packages/components/src/views/FileView.vue, ChapterComparePane, synced scroll

## Goal

Open two file tabs in side-by-side workspace panes with synchronized scroll. The existing
`ChapterComparePane` proves the reader and scroll-sync behaviour inside one `file:` tab. This task
moves the second document to the workspace level so a user can keep the EN chapter in the main
pane and the RU chapter in the right pane while switching other tabs.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 1h30m

## Steps

- [ ] Add a second document slot to the workspace store: `{ rightTabId: string | null }`, persisted with the existing `mt-workspace` payload and restored only when the id resolves.
- [ ] Render the right slot for `file:`/`run:` tabs through the existing `Splitpanes` layout; keep pipeline editor/graph modes unchanged.
- [ ] Add a `Compare EN/RU` action that opens the resolved counterpart path in the right slot.
- [ ] Share the proportional scroll-sync helper from `ChapterComparePane` between the internal compare pane and the workspace right slot.
- [ ] Add tests for cold restore, counterpart resolution, tab close clearing the right slot, and sync on/off.
- [ ] Update `docs/steering/layout/workspace.md` and `docs/steering/layout/studio.md`.

## Done when

- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/workspace src/App*.test.ts src/views/ChapterComparePane.test.ts` exits 0.
- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vue-tsc --noEmit` exits 0.
- `pnpm lint` and `pnpm typecheck` exit 0.
<!-- provenance: row=ba1fd7a98e5a -->
