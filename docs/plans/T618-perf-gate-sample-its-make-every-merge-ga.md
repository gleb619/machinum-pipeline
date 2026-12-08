# T618 — perf(gate): sample ITs make every merge gate 30-50 min, capping loop throughput

## Keywords

Keywords: merge-worktree.sh, merge lock, sample ITs, MERGE_LOCKED, throughput

## Goal

`scripts/merge-worktree.sh` runs `pnpm test` as its last guardrail. That command ends with the
two sample integration suites:

```
pnpm -C samples/sample1-tutorial run test
pnpm -C samples/sample2-practical run test
```

Each takes 15-20 min because it drives real pipelines. The whole gate therefore runs 30-50 min, and
the gate holds the per-main-checkout merge lock for all of it. The second compose slot waits for
that lock, hits the 30-minute `MERGE_LOCK_TIMEOUT_MS`, and dies with
`MERGE_LOCKED: merge lock ... held by pid <n>` — its row goes Blocked although the work is fine.

Measured on 2026-12-08: T593's gate ran 44 min, T594's 31+ min, and T594's first attempt failed
on `MERGE_LOCKED`.

Cut the gate time so the second slot waits minutes, not half an hour.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: -

## Steps

- [ ] Measure where the gate spends its time: run the guardrail commands one by one in a task
      worktree and record the duration of `pnpm turbo build`, `pnpm typecheck`, `pnpm test`, the
      root `vitest run` and each sample suite.
- [ ] Decide the cut: keep the sample ITs out of the per-merge guardrail (run them once per batch
      or on a schedule) or shorten them. The per-merge guardrail must still cover the package
      suites, typecheck and lint.
- [ ] Keep the guardrail honest: a green gate must still mean the branch's own tests pass.
- [ ] Raise the merge lock wait only as a fallback, never as the fix for a slow gate.

## Done when

- A task worktree guardrail run finishes in under 15 min, and the timing table from the first step
      is in this plan.
- `scripts/merge-worktree.sh` still fails a branch whose own tests fail.
- `pnpm exec biome ci .` and the repo's guardrail tests pass.
<!-- provenance: row=e110119beb0b -->
