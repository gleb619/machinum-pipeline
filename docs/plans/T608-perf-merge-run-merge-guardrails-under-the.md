# T608 — perf(merge): run merge guardrails under the shared heavy-run lock

## Keywords

Keywords: scripts/merge-worktree.sh, guardrails, pnpm build, pnpm test, scripts/heavy-run.sh, HEAVY_SLOTS, /tmp/heavy-tests

## Goal

`scripts/merge-worktree.sh:174` runs raw `pnpm build`, `pnpm typecheck` and `pnpm test` as merge
guardrails. `docs/steering/tech.md` requires every heavy test/build to run through
`scripts/heavy-run.sh`, which caps the box at two slots. Two concurrent merges therefore launch
two full suites at once, outside the lock, and saturate the host for every other agent.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Change default `GUARDRAIL_CMDS` to `pnpm build:heavy` and `pnpm test:heavy`; keep biome and typecheck as-is.
- [ ] Keep `AT_MERGE_GUARDRAILS` as the explicit override for CI or a one-off.
- [ ] Test: two merge-worktree invocations in parallel; assert at most two heavy slots run and both finish.
- [ ] Record the median guardrail wall time for solo and for two concurrent merges; report both.
- [ ] Update `docs/steering/tech.md` and `docs/change-workflow.md` to name the heavy variants.

## Done when

- Two concurrent merges never exceed `HEAVY_SLOTS` test/build processes.
- Median wall time for two concurrent merges is within 5 % of the same pair under the old path, or the difference is reported.
- `scripts/merge-worktree.test.ts` exits 0.
<!-- provenance: row=bcbb97a4d34f -->
