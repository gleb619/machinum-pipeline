# T468 — refactor(studio): App shell event wiring replaces watch (toast, explain close)

## Keywords


Keywords: App.vue, useWorkspace, onChange, missingRunId, notifiedMissingRuns, activePipeline, explainOpen, workspace store

## Goal

S2 (policy §Migration S2): move the two App-shell reactions out of `watch` into the workspace
event channel that already exists (`useWorkspace({ onChange })`). A missing run id shows its toast
once when the tab becomes active; the Explain drawer closes when the active pipeline changes.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Extend the workspace subscription/`onChange` handler (or add `subscribe`) so active-tab
      changes are observable without a Vue watcher.
- [ ] Fire the `missingRunId` toast/notification from the active-tab handler; keep the
      `notifiedMissingRuns` dedupe. Delete `watch(missingRunId)`.
- [ ] Close `explainOpen` from the same handler when the active pipeline changes. Delete
      `watch(activePipeline)`.
- [ ] Tests: unknown run URL shows one toast (not per render); switching pipelines closes Explain;
      back/forward hash navigation behaves the same.

## Done when

- `grep -n "watch(" packages/components/src/App.vue` shows only watchers owned by other tasks
  (ideally none after T467) and the App tests are green.
- `pnpm --filter=@mt/components exec vitest run src/App.test.ts` green.
<!-- provenance: row=796b10e3e686 -->
