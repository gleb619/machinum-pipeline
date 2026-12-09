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

- [x] Measure in a task worktree: time each guardrail separately — `pnpm exec biome ci .`,
      `pnpm build`, `pnpm typecheck`, `pnpm test` — and split `pnpm test` into its three parts:
      `turbo test`, the root `vitest run`, and each direct sample run.
- [x] Repeat the measurement on a branch that touches `packages/core` and on one that touches only
      `packages/components`. Record both tables; a warm cache hides the cost of a cold one.
- [x] Name the dominant cost from the tables. If the direct sample runs dominate, move them out of
      the per-merge guardrail (run them once per batch or on a schedule) or shorten them. If the cold
      turbo phase dominates, cut the build scope. If host load dominates, put the guardrails behind
      the shared heavy-run lock.
- [x] Keep the guardrail honest: a green gate must still mean the branch's own tests pass.
- [x] Raise the merge lock wait only as a fallback, never as the fix for a slow gate.

## Measurements (2026-12-09, 8 cores, load ~5, heavy-run lock held)

Guardrail parts, worktree `feat/t618`. Cold values come from `--force` runs.

| Guardrail | Warm cache | Cold |
|---|---|---|
| `pnpm exec biome ci .` | 2.0 s | 2.0 s |
| `pnpm build` (`turbo build`) | 2.1 s | 1 m 18 s |
| `pnpm typecheck` (`turbo typecheck --force` + tail) | 18.1 s | 1 m 48 s |
| `turbo test` (48 tasks, samples included) | 3.7 s | 8 m 08 s |
| root `vitest run` | 17.6 s | 17.6 s |
| direct `samples/sample1-tutorial` run | 2 m 00 s | 2 m 00 s |
| direct `samples/sample2-practical` run | 4 m 34 s | 4 m 34 s |

Cache invalidation by change scope (`turbo run test --dry=json`, test tasks that miss):

| Scope | Test tasks that rerun | Samples |
|---|---|---|
| `packages/components` only | `@mt/components`, `mt` | cache hit |
| `packages/core` (or `--force`) | all 18 | both rerun |

The direct sample runs were pure duplication: `turbo run test --dry=json` lists
`sample1-tutorial:test → vitest run` and `sample2-practical:test → vitest run --no-file-parallelism`
in the graph already. Before this change, turbo hashed only `src/`, `tests/`, `tsconfig.json`, so a
committed `pipelines/`, `lib/`, `waypoints/` or `mt.json` edit could replay a stale sample result;
the direct run was hiding that hole.

## Result

- `pnpm test` is now `turbo test --concurrency=2 && vitest run`; the two direct sample runs are gone.
- `turbo.json` `test` / `test:coverage` inputs are `$TURBO_DEFAULT$` (all git-tracked package files:
  54 sample input files instead of 25). `vitest.shared.ts` and both `tsconfig.base.json` files are
  global dependencies. A committed pipeline, fixture or config edit now invalidates the sample cache.
- Measured new gate: `pnpm test` 7 m 21 s cold (48 tasks) and 17.6 s warm; add cold build + typecheck
  + biome = about 10 m 30 s cold and about 40 s for a components-only branch. Both are under the
  20-minute target.
- Floor: the cold turbo test is 8 m 08 s because those are 48 real test tasks; samples are 6 m 34 s
  of it and must run whenever core/tools change. Removing their duplicate execution is the entire
  saving; cutting further would skip tests.
- Guardrail honesty: `scripts/turbo-test-inputs.test.ts` fails if the inputs shrink back;
  `scripts/check-sample-scripts.test.ts` fails if a sample is run outside the cached turbo graph.
- `samples/*` were already workspace packages, so routing them through turbo keeps them in
  `pnpm test`. `scripts/merge-worktree.sh` is unchanged: a red branch test still fails the gate.
- Unrelated gate blocker fixed: the checked-in annotation manifest missed `UC088` (T606), which
  failed `packages/webui/tests/api/annotations.test.ts` on every cold gate (kanban T619).

## Done when

- The timing tables from the first two steps are in this plan.
- A task worktree guardrail run finishes in under 20 min, or the plan records the measured floor and
      why it cannot go lower.
- `scripts/merge-worktree.sh` still fails a branch whose own tests fail.
- `pnpm exec biome ci .` and the repo's guardrail tests pass.
<!-- provenance: row=e94fb78c7e68 -->
