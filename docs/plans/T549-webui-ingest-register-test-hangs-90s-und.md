# T549 — webui ingest-register test hangs 90s under load: unbounded awaits

## Keywords

Keywords: packages/webui/tests/ingest-register.test.ts, packages/webui/server/utils/ingest-forwarder.ts, until, AbortSignal.timeout, MT_INGEST_PARENT

## Goal

The cross-process ingest test hangs for the full suite budget under load. Measured 2026-12-06 on
`main` (commit `8e4627c3`), merge gate `scripts/merge-worktree.sh`:

```
FAIL  tests/ingest-register.test.ts > cross-process ingest registration > forwards to a spawned child source in MT_INGEST_PARENT mode
Error: Test timed out in 90000ms.
❯ tests/ingest-register.test.ts (3 tests | 1 failed) 90127ms
```

The test body never settled. It did not fail at the `until()` deadline, because `until()` checks the
deadline only after `await cond()`: a fetch that never resolves can never time out. Three awaits on
that path have no bound:

- the poll `fetch(handle.url + '/ingest')` in the test (no signal, no timeout),
- the upstream `fetch(target)` in `packages/webui/server/utils/ingest-forwarder.ts` (no timeout), so a
  stalled child leaves the parent request open forever,
- `await new Promise((resolve) => child.once('exit', () => resolve()))` (no deadline), so a child that
  never exits hangs the test.

The child boot is not the slow part. Standalone the file is fast (`tests/ingest-register.test.ts
(3 tests) 692ms`). A standalone parent+child run measured the child boot at ~450 ms, the registration
at ~660 ms, the `ITEM` line at ~660 ms, and the child exit at ~676 ms; it passed 5/5 while the full
suite ran next to it. So an await on the ingest path never settles under load.

Fix the stall and bound every await on the path, so a slow peer fails fast instead of hanging.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Instrument and reproduce: run the root `pnpm test` until the file fails; log each poll's status
      and duration, the child's stdout and stderr, and the timestamps of "child registered", "ITEM
      printed" and "child exited". Name the await that never settles (poll fetch, upstream fetch, or
      child exit) and record it in the task outcome.
- [ ] Fix that await. If the poll fetch never settles, bound the upstream fetch in the ingest
      forwarder with `AbortSignal.timeout` so a stalled child yields `502` instead of an open
      request. If the child never exits, make the child shutdown path (`deregisterFromParent` →
      `lease.release()` → `closeAllConnections()`) finish instead of waiting forever.
- [ ] Make the test fail fast instead of hanging: give every fetch in the test an
      `AbortSignal.timeout(...)`, check the `until()` deadline before awaiting `cond()`, bound the
      child-exit wait, and put the child's stdout and stderr into the failure message.
- [ ] Verify: run `pnpm --filter=@mt/webui exec vitest run tests/ingest-register.test.ts` ten times
      in a row while a second vitest process adds load; then run one root `pnpm test` and
      `pnpm typecheck`.

## Done when

- The instrumented run names the await that stalled, and that await is gone.
- Every await on the ingest path is bounded: the poll fetch, the forwarder's upstream fetch and the
  child-exit wait each carry a deadline or an abort signal.
- The file passes ten consecutive runs under parallel load, and the root `pnpm test` is green.
- `pnpm typecheck` and `pnpm exec biome ci .` pass.

<!-- provenance: row=1ee8a5097c75 -->
