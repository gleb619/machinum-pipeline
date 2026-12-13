# T639 — loop: preparing plans mid-tick leaves untracked plan files, T525 guard red on the next TEST gate

## Keywords

Keywords: docs/kanban-loop.md, PREPARE, docs/plans, T525 guard, scripts/kanban-plan-files-tracked.test.ts, pnpm lint:md

## Goal

`scripts/kanban-plan-files-tracked.test.ts` went red twice on 2026-12-13 because the loop PREPARE step
created `docs/plans/T6xx-*.md` stubs and a TEST gate ran before the force-add commit. Make the ordering
explicit in the loop doc and make the guard failure name the file and its fix command.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] In `docs/kanban-loop.md` PREPARE, state that the plan force-add commit lands before any LINT/TEST gate runs in the same tick.
- [ ] In `scripts/kanban-plan-files-tracked.test.ts`, change the assertion message so a failure names each untracked plan file and prints its `git add -f <file> && git commit` fix.
- [ ] Run `pnpm vitest:heavy scripts/kanban-plan-files-tracked.test.ts` and `pnpm lint:md`; both green on a clean tree.

## Done when

- `pnpm vitest:heavy scripts/kanban-plan-files-tracked.test.ts` exits 0.
- `pnpm lint:md` exits 0.
- The guard message on a simulated untracked plan prints the file path and the fix command.
<!-- provenance: row=58b65eaf439e -->
