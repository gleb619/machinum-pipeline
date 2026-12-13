# T629 — cli doctor.test.ts 'lists every stage and model' times out at 5s under full-suite load

## Keywords

Keywords: packages/cli/tests/commands/doctor.test.ts, doctorCommand, vitest testTimeout, packages/cli/vitest.config.ts

## Goal

`packages/cli/tests/commands/doctor.test.ts` test 'lists every stage and model with the mock backend
and no network call' exceeds the vitest default budget of 5000ms when the suite runs under load.
The test writes a pipeline module and imports it dynamically, so its runtime tracks the transform
cache miss and the machine load, not the doctor logic. The budget leaves no headroom, and the
failure aborts the whole `@mt/cli` suite at `bail: 1`.

Give the test an explicit timeout with load headroom. A timeout that only covers the solo time
reproduces the flake; the budget must cover the observed load factor.

## Verified facts

- Solo on `main` (2026-12-13 12:53): `CI=true pnpm --filter=@mt/cli exec vitest run tests/commands/doctor.test.ts`
  → 6 passed, target test 1778ms, file 1798ms. Vitest's default budget is 5000ms.
- Failure evidence (2026-12-11 17:00, T460 merge gate): `Error: Test timed out in 5000ms (5048ms)
  during pnpm test:heavy`.
- `packages/cli/vitest.config.ts` sets no `testTimeout`, so every test in the package inherits the
  5000ms default. The config also sets `bail: 1`, so one timeout aborts the remaining files.
- Repo convention for long tests is a per-test or per-suite timeout option:
  `packages/cli/tests/commands/run.remote.wait.test.ts:24` uses
  `describe('remote state wait helper', { timeout: 30_000 }, ...)`.
- Only the target test is slow. The other five tests in the file do not import a written module
  and finish well inside the default budget.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 20m
Estimated: 5m

## Steps

- [ ] Give the target test an explicit timeout of 30000ms through the vitest per-test timeout
  option, so the budget covers the 5000ms-plus load case with headroom.
- [ ] Leave the other five tests in the file on the default budget. A file-wide or package-wide
  `testTimeout` would hide future slow tests.
- [ ] Confirm the change does not mask a hang. Run the file alone and check the target test still
  finishes in roughly its solo time. A timeout must not hide a test that never settles.
- [ ] Verify with the repo gates: `pnpm exec biome ci .` and
  `pnpm --filter=@mt/cli exec vitest run tests/commands/doctor.test.ts` both pass.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Raise `testTimeout` for the whole `@mt/cli` project | Blanket budget hides every future slow test and masks real hangs. |
| Give the whole file a timeout | Same problem, smaller scope. Only the module-importing test is slow. |
| Speed up `importPipelineModule` | A separate concern. The reported defect is the budget, not the transform cost. |
| Drop the dynamic import from the test | Changes what the test covers. The doctor command must load a real pipeline module. |

## Done when

- `pnpm --filter=@mt/cli exec vitest run tests/commands/doctor.test.ts` → 6 passed, and the target
  test carries an explicit timeout above the 5000ms default.
- The target test still finishes in about two seconds when the file runs alone.
- `pnpm exec biome ci .` reports no errors.
<!-- provenance: row=dcf2e38cddef -->
