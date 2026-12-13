# T553 — a rebased worktree must not serve a stale Vite transform

Status: **Planned**. Merge-gate fix; no public API change.

## Keywords

Keywords: merge-worktree.sh, rebase, vite cache, node_modules/.vite, vitest stale transform, merge-worktree.test.ts, guardrails

## Goal

A worktree that was rebased must not run the suite against a cached transform of the old code. A
red test with a stack frame that points at no current source line is a cache artefact, not a
failure: the merge gate must drop the Vite cache after the rebase, before the guardrails run.

## Verified facts

- The merge gate is `scripts/merge-worktree.sh`. Its order is: rebase onto the base branch
  (line 199, `rebase_onto_base`), then the board reset (line 208), then the guardrails (line 234).
  The guardrails run in the rebased worktree, so they run vitest against the new code.
- The guardrails include the test suite: the default list is `("pnpm exec biome ci ." "pnpm lint:size"
  "pnpm build:heavy" "pnpm typecheck" "pnpm test:heavy")` (line 177).
- Vite keeps its transform cache in `node_modules/.vite` (per project) and a scratch dir in
  `node_modules/.vite-temp`. All three exist in this checkout: `node_modules/.vite/vitest`,
  `node_modules/.vite-temp`, `packages/tools/node_modules/.vite/vitest`.
- Evidence (2026-12-06, worktree `machinum-pipeline-t550`): a full-file run of
  `batch-title-translator.test.ts` failed with a stack frame at `203| if (!verdict.ok) throw new
  LineParityError(...)` — a line that is in no current source. The same file passed 18/18 three
  times in a row after `rm -rf node_modules/.vite node_modules/.vite-temp
  packages/tools/node_modules/.vite`.
- A compose worktree is reused across rounds: `at compose --worktree` keeps the same directory and
  branch while the branch is rebased, so the cache outlives the code it was built from.
- `scripts/merge-worktree.test.ts` already drives the script with a stub `pnpm` on `PATH` (the
  T633 tests), so a cache test can reuse that harness: the stub decides the guardrail outcome and
  the script leaves the worktree in place when a guardrail fails.

## Steps

- [ ] Drop the Vite caches in the worktree after the rebase and before the guardrails run: the root
  `node_modules/.vite` and `node_modules/.vite-temp`, plus every `packages/*/node_modules/.vite`.
  Print one line naming what was dropped, so the gate log shows the cache reset.
- [ ] Keep the drop inside the worktree only. Never touch the main checkout's caches.
- [ ] Add a test to `scripts/merge-worktree.test.ts`: create a worktree holding
  `node_modules/.vite/vitest/x.json` and `packages/tools/node_modules/.vite/vitest/y.json`, run the
  merge script with a guardrail that fails (so the worktree survives), and assert both cache dirs
  are gone afterwards.
- [ ] Add the companion test: the same setup with a passing guardrail merges and the cache is gone
  from the worktree before the merge completes.
- [ ] Keep `scripts/merge-worktree.sh` and `scripts/merge-worktree.test.ts` under the file-size
  gate: the ts gate errors above 600 lines, and both files are already over the 300-line warning.
- [ ] Run the gates: `pnpm exec vitest run scripts/merge-worktree.test.ts`,
  `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm lint:size`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Delete the cache in the compose agent before the gate | The gate is the only place that knows the worktree was rebased; an agent-level step is skipped whenever the merge runs outside compose. |
| Always start the test suite with `--no-cache` | Vitest has no such flag for the transform cache, and clearing it per run would slow every suite. |
| Rebuild the worktree from scratch after the rebase | A fresh worktree loses the installed `node_modules` and costs minutes per merge. |
| Trust the green-suite retry in `run_guard` | It retries a vitest exit code 1 with a green suite; a stale transform produces a red suite, so the retry never helps. |

## Done when

- A worktree whose `node_modules/.vite` holds a stale transform has that cache dropped by the merge
  script after the rebase, before the guardrails run.
- `pnpm exec vitest run scripts/merge-worktree.test.ts` exits 0 and covers both the failing-guardrail
  and the passing-guardrail case.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm lint:size` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s
<!-- provenance: row=ae417f489e45 -->
