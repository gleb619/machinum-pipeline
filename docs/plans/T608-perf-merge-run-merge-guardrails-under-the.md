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

- [x] Change default `GUARDRAIL_CMDS` to `pnpm build:heavy` and `pnpm test:heavy`; keep biome and typecheck as-is.
- [x] Keep `AT_MERGE_GUARDRAILS` as the explicit override for CI or a one-off.
- [x] Test: two merge-worktree invocations in parallel; assert at most two heavy slots run and both finish.
- [x] Record the median guardrail wall time for solo and for two concurrent merges; report both.
- [x] Update `docs/steering/tech.md` and `docs/change-workflow.md` to name the heavy variants.

## Done when

- Two concurrent merges never exceed `HEAVY_SLOTS` test/build processes.
- Median wall time for two concurrent merges is within 5 % of the same pair under the old path, or the difference is reported.
- `scripts/merge-worktree.test.ts` exits 0.

## Result

`GUARDRAIL_CMDS` now runs `pnpm build:heavy` and `pnpm test:heavy`. Biome and `pnpm typecheck` stay
unchanged. `AT_MERGE_GUARDRAILS` still overrides the whole list.

**Test.** `scripts/merge-worktree.test.ts` holds a case named `queues concurrent merges through the
shared heavy-run lock (T608)`. It runs two merges in parallel. A fake `pnpm` sends `build:heavy` and
`test:heavy` to the real `scripts/heavy-run.sh`. With `HEAVY_SLOTS=1`, peak concurrent heavy
processes is 1, and both merges finish with `MERGED`. The case also asserts that the default
guardrail list contains both heavy commands.

**Wall time.** Synthetic workload of 2 s per heavy step. Median of 3 runs. The benchmark script is
`/home/boris/.at/compose/ce86a4ae/t608/bench.sh`.

| Case | Median wall time |
|---|---|
| solo, new (heavy) | 4069 ms |
| two concurrent, new, `HEAVY_SLOTS=2` | 4082 ms |
| solo, old (raw pnpm) | 4059 ms |
| two concurrent, old (raw pnpm) | 4071 ms |
| two concurrent, new, `HEAVY_SLOTS=1` | 10075 ms |

Two concurrent merges with the default `HEAVY_SLOTS=2` are 0.3 % slower than the old path
(4082 ms vs 4071 ms), inside the 5 % bound. Peak heavy processes is 2, equal to the slot cap. With a
single free slot the pair serializes at 10075 ms; the 2 s slot-poll interval adds about 2 s per
acquire.

**Commands.** `pnpm vitest:heavy scripts/merge-worktree.test.ts` → 20 tests passed.
`pnpm exec biome check scripts/merge-worktree.test.ts` → clean.

**Limit.** The wall-time numbers use a synthetic workload, not the real suite. The wrapper adds only
lock-acquire time; the guardrail commands themselves are unchanged.
<!-- provenance: row=bcbb97a4d34f -->
