# T358 — run.remote.test.ts Ctrl+C-pause test is flaky under full-suite load

## Keywords

Keywords: packages/cli/tests/commands/run.remote.test.ts, waitForState, waitForRunId, remote pause, test timeout, vitest

## Goal

Two tests in `packages/cli/tests/commands/run.remote.test.ts` fail under full-suite load:

```text
Timed out waiting for run state paused
```

The same tests pass 4/4 in isolation. The board row T366 tracks the same defect from another
observation.

The wait helpers use a hard-coded 15 s budget:

```ts
async function waitForRunId(timeoutMs = 15_000): Promise<string>
async function waitForState(runId: string, wanted: string, timeoutMs = 15_000): Promise<void>
```

Under load the remote run reaches the paused state later than 15 s after the CLI reports the run id.
The budget is a magic number with no relation to the work it waits for.

The fix names the budget, raises it, and locks the helper contract with a test.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m59s

## Steps

- [ ] Measure the defect: run the file alone and confirm it passes, then note that the reported
  failures happen only under load:
  `pnpm --filter=@mt/cli exec vitest run tests/commands/run.remote.test.ts` → 4 passed.
- [ ] Name the budget in `packages/cli/tests/commands/run.remote.test.ts`. One constant,
  `REMOTE_WAIT_BUDGET_MS = 45_000`, replaces the two hard-coded `15_000` defaults. The constant
  carries one short comment: the remote run reaches `paused` under load in about half a minute.
- [ ] Raise the describe timeout from `60_000` to `180_000`. Each test may now wait up to the full
  budget, and the 60 s per-test ceiling cuts the wait short.
- [ ] Add a test for the helper contract. The wait must stop at its deadline and throw an error
  that names the wanted state. Use a temporary run directory that never reaches the wanted state.
  Put the test next to the file it covers.
- [ ] Verify: `pnpm --filter=@mt/cli exec vitest run tests/commands/run.remote.test.ts` passes, and
  the new helper test passes alone.

## Done when

- `pnpm --filter=@mt/cli exec vitest run tests/commands/run.remote.test.ts` reports 4 passed.
- The new helper test passes alone and in the package suite.
- A full-suite run reports no `Timed out waiting for run state`:
  `scripts/heavy-run.sh pnpm turbo test --concurrency=1 --filter=./packages/*`.
- The change touches only `packages/cli/tests/commands/run.remote.test.ts` and the new test file.

## Note

T366 tracks the same defect. Close T366 when this change lands.
