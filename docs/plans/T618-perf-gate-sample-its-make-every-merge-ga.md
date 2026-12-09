# T618 — perf(gate): sample ITs make every merge gate 30-50 min, capping loop throughput

## Keywords

Keywords: merge-worktree.sh, merge lock, sample ITs, MERGE_LOCKED, guardrails, pnpm test, turbo cache

## Goal

`scripts/merge-worktree.sh` runs four guardrails: `pnpm exec biome ci .`, `pnpm build`,
`pnpm typecheck`, `pnpm test`. The gate holds the per-main-checkout merge lock for its whole run, so
a slow gate blocks the second compose slot until it hits the 30-minute `MERGE_LOCK_TIMEOUT_MS` and
dies with `MERGE_LOCKED`.

`pnpm test` ends with two sample suites that run outside the turbo graph, so they are never cached:

```
pnpm -C samples/sample1-tutorial run test
pnpm -C samples/sample2-practical run test
```

Measured on 2026-12-08:

- T607's gate ran 18.6 min (branch commit 14:10:46 → merge commit 14:29:22; one base-move retry
  included).
- T601's gate was 27 min in and still inside `pnpm test`: the turbo test phase took ~17 min, then the
  first direct sample run (`vitest run --no-file-parallelism`) had been going 8+ min.
- For a components-only change the turbo test phase alone took 1m48s for 48 tasks.

Cut the gate so the second slot waits minutes, not half an hour. A green gate must still mean the
branch's own tests pass.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Measure in a task worktree: time each guardrail separately — `pnpm exec biome ci .`,
      `pnpm build`, `pnpm typecheck`, `pnpm test` — and split `pnpm test` into its three parts:
      `turbo test`, the root `vitest run`, and each direct sample run.
- [ ] Repeat the measurement on a branch that touches `packages/core` and on one that touches only
      `packages/components`. Record both tables; a warm cache hides the cost of a cold one.
- [ ] Name the dominant cost from the tables. If the direct sample runs dominate, move them out of
      the per-merge guardrail (run them once per batch or on a schedule) or shorten them. If the cold
      turbo phase dominates, cut the build scope. If host load dominates, put the guardrails behind
      the shared heavy-run lock.
- [ ] Keep the guardrail honest: a green gate must still mean the branch's own tests pass.
- [ ] Raise the merge lock wait only as a fallback, never as the fix for a slow gate.

## Done when

- The timing tables from the first two steps are in this plan.
- A task worktree guardrail run finishes in under 20 min, or the plan records the measured floor and
      why it cannot go lower.
- `scripts/merge-worktree.sh` still fails a branch whose own tests fail.
- `pnpm exec biome ci .` and the repo's guardrail tests pass.
<!-- provenance: row=e94fb78c7e68 -->
