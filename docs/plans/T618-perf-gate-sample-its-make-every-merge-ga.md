# T618 — perf(gate): find what makes a merge gate slow and cut it

## Keywords

Keywords: merge-worktree.sh, merge lock, MERGE_LOCKED, guardrails, pnpm test, sample ITs, turbo cache

## Goal

`scripts/merge-worktree.sh` runs four guardrails: `pnpm exec biome ci .`, `pnpm build`,
`pnpm typecheck`, `pnpm test`. The gate holds the per-main-checkout merge lock for its whole run, so
a slow gate blocks the second compose slot until it hits the 30-minute `MERGE_LOCK_TIMEOUT_MS` and
dies with `MERGE_LOCKED`.

The dominant cost is not identified, and the numbers on record disagree:

- T598's gate (2026-12-08, warm turbo cache, only `@mt/components` changed): ~2.5 min end to end
  (13:45 → 13:48:37). Its turbo test phase alone took 1m48s for 48 tasks.
- T593's gate: 44 min. T594's gate: 31+ min, and T594's first attempt died `MERGE_LOCKED` after
  waiting out the lock timeout.

Candidates: the two direct sample runs at the end of `pnpm test` (they run outside the turbo graph,
so they are never cached), the cold build of every package when the branch touches `core`/`tools`, or
host load from concurrent suites.

Find the real cost, then cut it. A green gate must still mean the branch's own tests pass.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: -

## Steps

- [ ] Measure in a task worktree: time each guardrail separately — `pnpm exec biome ci .`,
      `pnpm build`, `pnpm typecheck`, `pnpm test` — and split `pnpm test` into its three parts:
      `turbo test`, the root `vitest run`, and each direct sample run
      (`pnpm -C samples/sample1-tutorial run test`, `pnpm -C samples/sample2-practical run test`).
- [ ] Repeat the measurement on a branch that touches `packages/core` and on one that touches only
      `packages/components`. Record both tables; a warm cache hides the cost of a cold one.
- [ ] Name the dominant cost from the tables. If the direct sample runs dominate, move them out of
      the per-merge guardrail. If the cold build dominates, cut the build scope. If host load
      dominates, put the guardrails behind the shared heavy-run lock.
- [ ] Keep the gate honest: a green gate must still mean the branch's own tests pass.
- [ ] Raise the merge lock wait only as a fallback, never as the fix for a slow gate.

## Done when

- The timing tables from the first two steps are in this plan.
- The merge gate's wall-clock time is stated together with the measurement that produced it.
- `scripts/merge-worktree.sh` still fails a branch whose own tests fail.
- `pnpm exec biome ci .` and the repo's guardrail tests pass.
<!-- provenance: row=a313f9cb16d0 -->
