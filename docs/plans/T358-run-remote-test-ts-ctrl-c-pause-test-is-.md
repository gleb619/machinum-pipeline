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

- [x] Measure the defect: run the file alone and confirm it passes, then note that the reported
  failures happen only under load:
  `pnpm --filter=@mt/cli exec vitest run tests/commands/run.remote.test.ts` → 4 passed.
- [x] Name the budget in `packages/cli/tests/commands/run.remote.test.ts`. One constant,
  `REMOTE_WAIT_BUDGET_MS = 45_000`, replaces the two hard-coded `15_000` defaults. The constant
  carries one short comment: the remote run reaches `paused` under load in about half a minute.
- [x] Raise the describe timeout from `60_000` to `180_000`. Each test may now wait up to the full
  budget, and the 60 s per-test ceiling cuts the wait short.
- [x] Add a test for the helper contract. The wait must stop at its deadline and throw an error
  that names the wanted state. Use a temporary run directory that never reaches the wanted state.
  Put the test next to the file it covers.
- [x] Verify: `pnpm --filter=@mt/cli exec vitest run tests/commands/run.remote.test.ts` passes, and
  the new helper test passes alone.
- [x] Root-cause the remaining flake. The raised budget did not fix the timeout. The fixture gates
  the remote run so the pause always lands on a live run.

## Done when

- `pnpm --filter=@mt/cli exec vitest run tests/commands/run.remote.test.ts` reports 4 passed.
- The new helper test passes alone and in the package suite.
- A full-suite run reports no `Timed out waiting for run state`:
  `scripts/heavy-run.sh pnpm turbo test --concurrency=1 --filter=./packages/*`.
- The change touches only `packages/cli/tests/commands/run.remote.test.ts` and the new test file.

## Note

T366 tracks the same defect. Close T366 when this change lands.

## Deviation

The wait implementation lives in a new helper module, `packages/cli/tests/commands/run.remote-wait.ts`,
next to the test that covers it (repo precedent: `tests/commands/explain-helpers.ts`). Importing
`run.remote.test.ts` from the new contract test would make Vitest register that file's suite in the
importing file, so the four remote tests would run twice in the package suite. The budget constant
`REMOTE_WAIT_BUDGET_MS` stays in `run.remote.test.ts` as planned.

The change touches three files:

- `packages/cli/tests/commands/run.remote.test.ts`
- `packages/cli/tests/commands/run.remote-wait.ts`
- `packages/cli/tests/commands/run.remote.wait.test.ts`

### The budget was not the cause

The raised budget did not fix the flake. The previous attempt still failed with
`Timed out waiting for run state paused` after 47.9 s. The state file never showed `paused`
inside the budget. Two engine facts explain it:

- `markRunDone` drives `paused → resumed → running → done`. A pause that is still pending when
  the drain ends is unwrapped instead of honoured, so `paused` is a transient state.
- The pause route answers `200` even when it pauses nothing. A pause on a finished run is a lie.

The test asserted on that transient state and fired the pause from a lagging snapshot. Under load
the run reached `done` before the pause landed.

### Gate fixture

The fixture now gates the remote run. The pipeline tool waits for a gate file that only the test
opens. The run stays alive and pausable while the test inspects its states, so the pause lands on
a live run and the `paused` state persists. `afterEach` opens the gate and waits for the run to
finish, so the teardown does not delete the server directory under a running run.

The fixture keeps a literal `.to("jsonl://./...")` string in the module source. The sync output
scope discovers output files by scanning the pipeline source for that call, so the string is
load-bearing. A config-style target step is not discovered.

## Evidence

- `pnpm --filter=@mt/cli exec vitest run tests/commands/run.remote.test.ts` → 4 passed.
- `pnpm --filter=@mt/cli exec vitest run tests/commands/run.remote.wait.test.ts` → 2 passed.
- 6 rounds of the remote file under 8 CPU hogs → 4 passed in every round.
- `scripts/heavy-run.sh pnpm --filter=@mt/cli test` → 47 files, 394 tests passed.
- `scripts/heavy-run.sh pnpm turbo test --concurrency=1 --force --filter=./packages/*` → 46 tasks
  successful, no `Timed out waiting for run state`.
- `pnpm exec biome check` on the three changed files → clean.
- `scripts/heavy-run.sh pnpm --filter=@mt/cli exec tsc --noEmit` → clean.
