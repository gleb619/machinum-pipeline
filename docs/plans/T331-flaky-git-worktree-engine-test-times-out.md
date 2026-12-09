# T331 — Flaky: git-worktree engine test times out under parallel pnpm test load

## Keywords

Keywords: packages/core/tests/engine/git-worktree.test.ts, mergeWorktreeToMain, flaky, vitest timeout, parallel load, git operations

## Goal

`pnpm test`: `tests/engine/git-worktree.test.ts > mergeWorktreeToMain rebase+FF timed out at 5000ms`; passes
standalone. The suite sets `describe(..., { timeout: 90_000 })` at the top level, but the failing case still
hits a 5000 ms default — an inner `describe`/`it` (or a `beforeEach` hook) without its own timeout inherits
vitest's 5 s default instead of the suite's 90 s, and real `git init`/`rebase` work under
`--concurrency=2` load occasionally exceeds it. Fix the flake, not the symptom: give the timing-sensitive
cases/hooks the same explicit budget as the suite (or move shared repo setup into a per-file fixture with a
generous hook timeout), so the test passes under full-suite load.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Reproduce locally under load: run the file concurrently with another suite
      (`pnpm vitest:heavy packages/core/tests/engine/git-worktree.test.ts` while a second vitest project
      runs), capture the timeout failure mode (which it/hook reports 5000 ms).
- [ ] Fix the timeout inheritance: add explicit `{ timeout }` to the inner `describe('mergeWorktreeToMain')`
      block and any `beforeEach`/`afterEach` hooks doing git work, matching the suite's 90 s budget (or the
      measured worst-case + margin).
- [ ] Verify under the same load twice consecutively without a failure; also run standalone to confirm no
      regression.

## Done when

- Two consecutive loaded runs of
  `pnpm vitest:heavy packages/core/tests/engine/git-worktree.test.ts` alongside another vitest project exit 0.
- Standalone run exits 0 (`43 tests` passing).
- `pnpm exec biome ci packages/core && pnpm typecheck` exits 0.

<!-- provenance: row=73feeb449630 -->
