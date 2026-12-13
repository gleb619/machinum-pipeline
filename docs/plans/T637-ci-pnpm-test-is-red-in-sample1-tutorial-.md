# T637 — ci: pnpm test is red in sample1-tutorial and sample2-practical on local main

## Keywords

Keywords: samples/sample1-tutorial, samples/sample2-practical, pnpm test, vitest, MT_HOME, node_modules, T620, T622, scripts/heavy-run.sh

## Goal

Both sample test packages fail on local main while the workspace suites pass (1649/1649). sample2 alone
does not finish within 300 s. The two candidate causes are the environment (copied `node_modules` without
pnpm symlinks, T620/T622) and a real sample regression. Reproduce each suite in isolation, name the cause
with evidence, then make both sample suites pass under the heavy lock.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 22m30s

## Steps

- [ ] Reproduce each suite alone under the heavy lock: `scripts/heavy-run.sh pnpm -C samples/sample1-tutorial run test`, then the same for `sample2-practical`; record exit code and the first failing line.
- [ ] Inspect `samples/*/node_modules` for real package copies instead of pnpm symlinks (T620/T622); `pnpm install --force` at the repo root if copies are found, then re-run the failing suite.
- [ ] If sample2 exceeds the 300 s cap, identify the slowest test file with the vitest reporter and fix only that file (timeout, fixture size), not the whole suite.
- [ ] If the failure is a real regression, add one deterministic regression test that fails before the fix and passes after it.
- [ ] Re-run both sample suites under the heavy lock and record the exit codes.

## Done when

- `scripts/heavy-run.sh pnpm -C samples/sample1-tutorial run test` exits 0.
- `scripts/heavy-run.sh pnpm -C samples/sample2-practical run test` exits 0.
- `scripts/heavy-run.sh pnpm test:heavy` exits 0.
<!-- provenance: row=a002ab8e28cd -->
