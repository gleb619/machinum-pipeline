# T587 — feat(studio): Lab Flow shows the pipeline and nested step that use the selected tool

## Keywords

Keywords: LabView.vue, fetchExplanation, explain-api.ts, ExplainPanel.vue, flattenExplanation, nested pipeline, lab-flow

## Goal

The Lab Flow view currently explains `usedBy[0]` and reads `runnable.pipelines[0].steps`. It ignores
nested pipelines and never checks that the shown step is the selected tool. It can display a
plausible but unrelated flow.

Flow must find the pipeline and nested step that actually contain the selected tool. When several
files or steps match, show a selector. When none match, show an explicit missing state.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 22m30s

## Steps

- [ ] Extract the nested explanation flattener from `ExplainPanel.vue` into `lib/explain-rows.ts`.
- [ ] Export `flattenExplanation()`, `findToolSteps()` and path-keyed row ids; keep ExplainPanel test ids unchanged.
- [ ] In Lab, fetch the full explanation for the chosen `usedBy` file; flatten all pipelines and `nested` children.
- [ ] Match `step.type === 'tool' && step.name === selected.name`; highlight every match.
- [ ] Add file and pipeline selectors; default to `source`, then first match.
- [ ] Add `lab-flow-tool-missing`; never render unrelated steps.
- [ ] Show file, runnable kind/id, pipeline count, mode and total steps in the header.
- [ ] Tests: tool in the second process pipeline, nested tool, two `usedBy` files, multiple matches, no match, out-of-order responses.

## Done when

- Flow always names a pipeline that contains the selected tool, or shows the missing state.
- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/views/LabView.test.ts src/panes/ExplainPanel.test.ts` exits 0.
- `pnpm lint:vue-watch` and `pnpm --filter=@mt/components run typecheck` exit 0.
<!-- provenance: row=7d225f6615b2 -->
