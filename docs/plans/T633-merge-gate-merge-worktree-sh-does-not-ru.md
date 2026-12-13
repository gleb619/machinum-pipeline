# T633 — the merge gate must run the size gate

Status: **Planned**. Change the guardrail list, not the gate; no public API change.

## Keywords

Keywords: merge-worktree.sh,guardrails,GUARDRAIL_FAIL,lint:size,lint-file-size.ts,AT_MERGE_GUARDRAILS,merge-worktree.test.ts,docs/steering/tech.md

## Goal

A merge that pushes a file over the size limit must fail at the gate, not land on `main`. The
merge gate runs biome, the build, the typecheck and the test suite, but never the file-size gate,
so an oversize file reaches `main` and turns `pnpm lint` red there.

## Verified facts

- The gate is `scripts/merge-worktree.sh`. Its default guardrail list is one array
  (line 176): `GUARDRAIL_CMDS=("pnpm exec biome ci ." "pnpm build:heavy" "pnpm typecheck"
  "pnpm test:heavy")`. The list is only used when the worktree has `package.json` and
  `node_modules` (line 175); otherwise the guardrails are skipped with a message (line 179).
- `AT_MERGE_GUARDRAILS` replaces the whole list (line 174) and `--no-guardrails` skips it
  (line 172). Both behaviours stay as they are.
- Every guardrail runs through `run_guard` (line 160): the command is `eval`ed in the worktree,
  its output goes to a log file, and the last 40 lines are printed to the console (line 167).
  So the size gate's own violation lines (`<path>: <lines> lines (error, limit 600)`) reach the
  console, and a failure prints `GUARDRAIL_FAIL: <cmd>` (line 239).
- The size gate is `pnpm lint:size` → `pnpm lint:size:md && pnpm lint:size:ts`
  (`package.json` lines 18–20). It exits 1 on an error-level violation, and it re-scans once
  before failing, so a file that a concurrent writer is changing does not fail the gate (T552).
- The miss is proven: T491 grew `packages/tools/src/modification/chapter-translator.ts` from 594
  to 607 lines. The merge gate was green, `main` landed at 607 lines, and `pnpm lint:size:ts`
  went red there. Board row T632 repaired the file; this row closes the hole that let it in.
- `scripts/merge-worktree.test.ts` covers the guardrail behaviour: the default list is exercised
  at line 235, `AT_MERGE_GUARDRAILS` at lines 251, 265, 289, 311, 329, and `--no-guardrails` at
  line 277. The default-list test only asserts that a failing guardrail blocks the merge, so
  adding a command to the list does not break it.
- The guardrail list is documented in `docs/kanban-loop.md` (line 141) and in
  `docs/steering/tech.md` (line 66).

## Steps

- [ ] Add the size gate to the default guardrail list in `scripts/merge-worktree.sh` (line 176),
  right after biome and before the two heavy commands: a cheap gate fails fast, before the
  build and the suite spend minutes. The list becomes
  `("pnpm exec biome ci ." "pnpm lint:size" "pnpm build:heavy" "pnpm typecheck" "pnpm test:heavy")`.
- [ ] Keep the escape hatches unchanged: `AT_MERGE_GUARDRAILS` still replaces the whole list and
  `--no-guardrails` still skips it. `AT_MERGE_GUARDRAILS` must not be set by the loop or by
  `at compose` — it leaks into nested `merge-worktree.sh` calls.
- [ ] Extend `scripts/merge-worktree.test.ts` with a test that pins the new default list: run the
  merge script with a stub `pnpm` on `PATH` that appends every invocation to a log file and exits
  0, then assert the log holds the size gate command and that the merge still reports `MERGED`.
  Add a second case where the stub exits 1 for the size gate only: the run must print
  `GUARDRAIL_FAIL` and must not merge. The stub goes on `PATH` for the script, so the real
  `pnpm` is never called.
- [ ] Update the two places that name the guardrails: `docs/kanban-loop.md` (line 141) and
  `docs/steering/tech.md` (line 66).
- [ ] Run the gates: `pnpm exec vitest run scripts/merge-worktree.test.ts`,
  `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm lint:size`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Run the whole `pnpm lint` as a guardrail | The markdownlint gate and the vue-watch gate duplicate work the merge does not need; the size gate is the gate that let T491 through. |
| Raise the size limit instead | Hides the growth instead of catching it. |
| Put the size check in the compose agent's own test command | The agent's test command runs before the rebase; the guardrail list is the one that runs after it. |
| Make the size gate a separate script that only the loop runs | The hole is in the merge gate; every merge path uses the same script. |

## Done when

- `pnpm exec vitest run scripts/merge-worktree.test.ts` exits 0.
- A worktree whose tree has a file over the size limit fails the merge with
  `GUARDRAIL_FAIL: pnpm lint:size` and prints the offending path.
- `pnpm lint:size` exits 0 on `main`.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m33s
<!-- provenance: row=6dde55fc3b25 -->
