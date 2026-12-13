# T630 — the merge gate must name the failing test, not only the package

Status: **Planned**. `scripts/` is not a published package, so no public API change.

## Keywords

Keywords: scripts/merge-worktree.sh, run_guard, GUARDRAIL_FAIL, vitest FAIL lines, scripts/merge-worktree.test.ts, merge gate diagnostics

## Goal

When a guardrail fails, the merge gate must print the failing test names. Today the guard output
is the last 40 lines of the log, and turbo's per-package summary ends with
`Failed: @mt/webui#test` — a package name, not a test. A blocked row then has to be diagnosed by
re-running the suite by hand. The gate should name the failing tests itself.

## Verified facts

- `run_guard` (`scripts/merge-worktree.sh` line 158) writes the guard output to a temp log and
  prints `tail -n 40 "$log"`. The tail is the whole diagnostic.
- The guardrail list (line 177) is `pnpm exec biome ci .`, `pnpm lint:size`, `pnpm build:heavy`,
  `pnpm typecheck`, `pnpm test:heavy`. `pnpm test:heavy` runs `pnpm test` = `turbo test --concurrency=2 && vitest run`.
- Turbo prints the failing package's log and then a summary line `Failed: @mt/webui#test`. The
  summary carries the package, not the test file or the test name.
- Evidence: the T460 merge gate printed `Failed: @mt/webui#test` and exited 1 with no test name
  (2026-12-11 16:35). The webui suite passes alone in the same worktree (66 files, 413 passed),
  so the failure was not reproducible without the gate's load.
- The vitest text reporter prints one `FAIL <file> > <test name>` line per failing test. Those
  lines sit above turbo's summary in the same log, so the temp log already holds them — the gate
  only has to print them.
- `scripts/merge-worktree.test.ts` already drives the script with a stub `pnpm` on `PATH` and
  asserts on stdout (line 245 onward: default guardrails, `AT_MERGE_GUARDRAILS`, `--no-guardrails`,
  the vitest RPC-flake retry, the size gate). The new behaviour fits the same harness: a stub
  guard that prints a `FAIL` line and exits 1.

## Steps

- [x] In `run_guard`, when the guard fails, extract the failing test names from the temp log and
      print them before the tail: grep the vitest reporter's `FAIL` lines and the turbo
      `Failed: <pkg>#<task>` summary lines. Keep the existing `tail -n 40` output so the rest of
      the log stays visible.
- [x] Print the extracted names under a stable marker (for example `[guard] failing tests:`) so a
      reader — human or agent — can find them without parsing the whole tail.
- [x] Do not change the guard's exit code, the retry rule for the known vitest RPC flake, or the
      guardrail list. The change is diagnostic output only.
- [x] Add a test in `scripts/merge-worktree.test.ts`: a stub guard on `PATH` that prints a
      `FAIL packages/webui/tests/x.test.ts > some test` line plus a `Failed: @mt/webui#test`
      summary and exits 1; assert that the gate's stdout contains the failing test name and the
      marker, and that the run still blocks the merge.
- [x] Run the gates: `pnpm exec vitest run scripts/merge-worktree.test.ts`,
      `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm lint:size`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Raise the tail from 40 lines to the whole log | Drowns the reader in thousands of lines and still buries the names. |
| Run the suite again on failure to name the test | Doubles the gate's runtime for every failure, on a box that is already shared. |
| Make turbo print the test name | Turbo is not ours; its summary is package-level by design. |
| Patch the vitest reporter | The failure must be visible in the plain `pnpm test` output that every developer already runs. |

## Done when

- A failing guardrail prints the failing test file and test name in the gate's stdout.
- `pnpm exec vitest run scripts/merge-worktree.test.ts` exits 0, including the new case.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm lint:size` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s
<!-- provenance: row=6e8b0fba7938 -->
