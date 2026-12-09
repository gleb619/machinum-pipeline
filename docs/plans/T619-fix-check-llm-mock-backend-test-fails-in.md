# T619 — fix: check-llm mock-backend test fails in worktree merge gates

## Keywords

Keywords: samples/sample2-practical/check-llm.ts, samples/sample2-practical/tests/check-llm.test.ts, samples/sample2-practical/mt.local.json, readLlmConfig, findVaultRoot, worktree-only failure

## Goal

T260's merge gate failed twice on `sample2-practical tests/check-llm.test.ts > prints the mock backend
without touching the network` — the spawned `tsx check-llm.ts` subprocess exits 1 inside a fresh compose
worktree, while the same test passes 3/3 on the main checkout. Difference: gitignored local files
(`mt.local.json` at minimum) exist on main but not in a worktree; the subprocess then crashes or exits
non-zero. Find the exact crash line, fix the sample so `check-llm.ts` degrades honestly without
`mt.local.json` (mock path must exit 0 and print `backend: mock`), and make the test hermetic.

Evidence: `~/.at/compose-jobs/loop-1.0e987806.log` (round-2 block),
`~/.at/compose/*/t260/outcome.md` (`Error: Command failed: …/tsx check-llm.ts`).

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Reproduce in the worktree: `cd samples/sample2-practical && MT_LLM_TOOL=mock MT_VAULT=<keyless tmp
      vault> NODE_OPTIONS='--import tsx' ./node_modules/.bin/tsx check-llm.ts; echo $?` — capture the
      thrown error / non-zero exit and name the crash line (worktrees lack `mt.local.json`, so the
      failure shows up there, not on main).
- [ ] Fix the root cause in `check-llm.ts` (or the `readLlmConfig`/config layer if the bug lives there):
      a missing `mt.local.json` / unset `settings.llm.use` must not crash the mock path; missing optional
      config resolves to the documented defaults.
- [ ] Make the test hermetic: assert the mock path passes with no `mt.local.json` present (e.g. point the
      spawned run at a temp dir config or assert the honest-degradation output), so the suite can never
      depend on operator-local files.
- [ ] Regression check: run the full sample2 suite in the worktree (`CI=true npx vitest run` under
      heavy lock) and confirm 0 failures.

## Done when

- The reproduction command exits 0 in a fresh worktree (no `mt.local.json`) printing `backend: mock`.
- `cd samples/sample2-practical && CI=true npx vitest run` exits 0 (all files) inside the worktree.
- `pnpm exec biome ci samples/sample2-practical && pnpm typecheck` exits 0.
- After merge, requeue T260 (`at kanban status T260 Backlog`) so its merge gate re-runs on a fixed main.

<!-- provenance: row=899b7c1341dd -->
