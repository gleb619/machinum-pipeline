# T634 — the size-gate transient-oversize test must not race the CLI's first scan

Status: **Planned**. Fix the test handshake; `scripts/` is not a published package, so no public API change.

## Keywords

Keywords: lint-file-size.ts, lint-file-size.test.ts, scanWithRescan, MT_SIZE_RESCAN_DELAY_MS, MT_SIZE_TRACE_SCAN, transient oversize, first scan

## Goal

The size gate's CLI test must prove the transient-oversize path every time, not only on an idle
machine. Today it sleeps a fixed 600ms and hopes the CLI finished its first scan inside that
window. Under full-suite load it does not, the test fails, and every merge that runs the suite
turns red on an unchanged tree.

## Verified facts

- The failing test is `scripts/lint-file-size.test.ts` line 373 ("CLI > exits 0 and notes a
  transient oversize a concurrent writer shrank"). It writes `docs/big.md` with 400 lines, spawns
  the CLI with `MT_SIZE_RESCAN_DELAY_MS=1200`, sleeps 600ms, rewrites the file with 100 lines, then
  expects exit code 0 and `transient oversize: docs/big.md (400 lines)` on stdout.
- The CLI scans in `scanWithRescan` (`scripts/lint-file-size.ts` line 247): first scan; when it
  finds no error-level violation it returns at once (line 256); otherwise it waits `delayMs` and
  scans again (line 259). A file that is clean on the second scan becomes `transient` (line 263)
  and `main()` prints it (line 316).
- The transient note therefore requires the FIRST scan to see 400 lines. The CLI has to reach that
  first scan inside the test's 600ms window; the spawn is `tsx` (a fresh Node process) and the scan
  walks the tree. Under the merge gate's full suite (23 test files, 2 forks) the startup lands
  later than 600ms.
- Evidence: the T633 merge gate failed exactly there — `AssertionError: expected '' to contain
  'transient oversize: docs/big.md (400 lines)'` at `scripts/lint-file-size.test.ts:380`, followed
  by `GUARDRAIL_FAIL: pnpm test:heavy` in `~/.at/compose/ce86a4ae/t633/outcome.md`. The T633 diff
  touches neither file: it changes `scripts/merge-worktree.sh`, its test, and two docs.
- The CLI already has an env knob for the rescan delay (`MT_SIZE_RESCAN_DELAY_MS`, line 240), so a
  second env knob for scan tracing fits the file.
- `scanWithRescan` is exported and unit-tested (the test file imports it), so the trace must not
  change its behaviour when the env knob is unset.

## Steps

- [ ] Add a scan trace to `scripts/lint-file-size.ts`: when `MT_SIZE_TRACE_SCAN=1`, write
  `scan 1 done` and `scan 2 done` to stderr right after the scan each marker names — after the
  first scan (line 254) and after the second (line 259). stderr keeps stdout free for the gate's
  violation lines, and the knob stays off by default.
- [ ] Capture stderr in the test helper `runAsync` (`scripts/lint-file-size.test.ts` line 39) and
  expose a promise that resolves once a marker shows up in it.
- [ ] Rewrite the flaky test: spawn the CLI with `MT_SIZE_RESCAN_DELAY_MS=1200` and
  `MT_SIZE_TRACE_SCAN=1`, wait for the `scan 1 done` marker, then shrink `docs/big.md` to 100
  lines, then await the exit and assert exit 0 plus the transient note. The shrink then happens
  after the first scan by construction instead of by luck.
- [ ] Keep the existing unit coverage of `scanWithRescan` green: the trace is off unless the env
  knob is set, so the other tests stay unchanged.
- [ ] Run the gates: `pnpm exec vitest run scripts/lint-file-size.test.ts` three times, once of them
  while `pnpm test:heavy` runs in parallel, plus `pnpm exec biome ci .`, `pnpm typecheck`,
  `pnpm lint:size`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Widen the sleep (600ms → 3000ms) and the rescan delay | Still a race: it only widens the window and slows the test. |
| Drop the CLI-level test and cover `scanWithRescan` alone | The CLI's contract (exit 0 plus the transient note on stdout) loses its coverage. |
| Let the CLI rescan until the tree is stable | Changes the gate's semantics: a real oversize would need several rescan windows to fail, and every red gate would pay for them. |
| Watch the file's mtime from the test | The test cannot know when the CLI read the file; only the CLI knows that. |

## Done when

- `pnpm exec vitest run scripts/lint-file-size.test.ts` exits 0 on three consecutive runs, and once
  more while `pnpm test:heavy` runs in parallel.
- The test waits for the `scan 1 done` marker instead of sleeping a fixed time before the shrink.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm lint:size` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 25m
Estimated: 6m39s
<!-- provenance: row=0b965a823462 -->
