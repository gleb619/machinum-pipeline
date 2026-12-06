# T561 — kanban-loop PREPARE must force-add the plan file it writes (T525 guard fails main otherwise)

## Keywords

Keywords: docs/kanban-loop.md PREPARE, git add -f docs/plans, scripts/kanban-plan-files-tracked.test.ts, T525 guard, untracked plan

## Goal

`docs/plans/` is gitignored. `scripts/kanban-plan-files-tracked.test.ts` (from T525) fails when any board-referenced plan file is untracked, so every new task prepared by the loop turns `main` red at the next merge. Observed 2026-12-06: six plans (T543, T551, T555, T557, T558, T560) failed the gate.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 10m
Estimated: 2m30s

## Steps

- [ ] In `docs/kanban-loop.md` PREPARE, add `git add -f <plan file>` right after the plan is written, and a note that a compose branch must carry the plan file.
- [ ] Mention the same step in REVIEW for a task whose plan was created outside the loop.

## Done when

- `grep -n 'git add -f' docs/kanban-loop.md` prints the PREPARE step.
- `pnpm lint:md` passes.
<!-- provenance: row=7fb4ac2efe63 -->
