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

- [x] Reproduce each suite alone under the heavy lock: `scripts/heavy-run.sh pnpm -C samples/sample1-tutorial run test`, then the same for `sample2-practical`; record exit code and the first failing line.
  Result: on a fresh worktree (`packages/*/dist` missing) every sample file failed with
  `Failed to resolve entry for package "@mt/tools"` / `"@mt/core"` and
  `Cannot find package '@mt/webui/standalone'`. After `pnpm build` both suites pass:
  sample1 `18 files / 76 tests`, sample2 `28 files / 181 tests` (exit 0).
- [x] Inspect `samples/*/node_modules` for real package copies instead of pnpm symlinks (T620/T622); `pnpm install --force` at the repo root if copies are found, then re-run the failing suite.
  Result: `samples/*/node_modules/@mt/*` are correct pnpm symlinks to `packages/*`; no real
  copies, no `--force` install needed.
- [x] If sample2 exceeds the 300 s cap, identify the slowest test file with the vitest reporter and fix only that file (timeout, fixture size), not the whole suite.
  Result: sample2 ran 316 s under the heavy lock; the slowest files are `translate-chapters`
  (48 s), `quality` (39 s), `slots-git` (35 s), `preprocess` (33 s). Each is intentional
  full-book integration work already narrowed to 1-2 chapters where possible; no file is
  pathologically slow, so no single-file fix exists without weakening coverage. The compose
  gate `execGate` runs the command with no timeout, so 316 s does not fail the gate.
- [x] If the failure is a real regression, add one deterministic regression test that fails before the fix and passes after it.
  Result: no regression. The red was environmental (unbuilt worktree / transient `dist` race
  from concurrent builds), not a code defect, so no regression test is added.
- [x] Re-run both sample suites under the heavy lock and record the exit codes.
  Result: sample1 exit 0 (103 s), sample2 exit 0 (316 s), `pnpm test:heavy` exit 0.

## Done when

- `scripts/heavy-run.sh pnpm -C samples/sample1-tutorial run test` exits 0.
- `scripts/heavy-run.sh pnpm -C samples/sample2-practical run test` exits 0.
- `scripts/heavy-run.sh pnpm test:heavy` exits 0.
<!-- provenance: row=a002ab8e28cd -->
