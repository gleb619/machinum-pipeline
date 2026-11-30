# T469 — refactor(studio): panes/drawers/dialog use mount+open() lifecycle, not watch

## Keywords


Keywords: ExplainPanel.vue, InspectPanel.vue, RunInspectDrawer.vue, RunDrawer.vue, StatusTransportModal.vue, GraphRunDialog.vue, onMounted, emit close, open, close

## Goal

S3a–c (policy §Migration S3): panels and drawers load when mounted, not when a prop flips.
`ExplainPanel`, `InspectPanel`, `RunInspectDrawer` are mounted behind a parent `v-if` and load in
`onMounted`, emitting `close`. `RunDrawer`/`StatusTransportModal` expose `open()`/`close()`;
`GraphRunDialog` resets when keyed per node and moves its phase changes into result/error events.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 22m30s

## Steps

- [ ] S3a: `ExplainPanel`, `InspectPanel`, `RunInspectDrawer` load in `onMounted`; parents use
      `v-if`; both emit `close` instead of reacting to an `open` prop.
- [ ] S3b: `RunDrawer` and `StatusTransportModal` expose `open(payload)`/`close()` via
      `defineExpose`; `logLevel` persists from the select's `@change`; cleanup stays in
      `onBeforeUnmount`.
- [ ] S3c: `GraphRunDialog` resets via a per-node `:key` or `open()`; phase changes happen in the
      run/result handlers (`emit('result')`, `emit('error')`), not in a watcher.
- [ ] Tests: open/close/reopen each surface; node switch resets the dialog; run result and error
      phases; log-level persistence.

## Done when

- The five files contain no `watch(`/`watchEffect(`; their existing tests plus the new cases are
  green (`pnpm --filter=@mt/components exec vitest run src/panes src/shell` or the file list).
<!-- provenance: row=267618eaa699 -->
- `pnpm exec biome ci packages/components/src` passes on the touched files.
- `pnpm --filter=@mt/components typecheck` (vue-tsc) exits 0 with the refactored files.
