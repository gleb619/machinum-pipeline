# T570 — merge-worktree: any uncommitted plan-file edit in main blocks every merge

## Keywords

merge-worktree.sh, main_dirty, docs/kanban.md, docs/plans, MAIN_DIRTY, MAIN_BUSY,
scripts/merge-worktree.test.ts, git pathspec

## Goal

`main_dirty()` in `scripts/merge-worktree.sh` exempts `docs/kanban.md` only:

```
git status --porcelain --untracked-files=no -- ':!docs/kanban.md'
```

A tracked file under `docs/plans/` that carries an uncommitted edit in the main checkout makes that
command print a path, so every merge exits `MAIN_DIRTY` until the edit is committed. The controller
hit this on 2026-12-07: the T564 result section was written into a plan file in the main checkout,
and the next merge aborted. `docs/plans/` is gitignored but its files are force-added, so the edit
is a tracked change and the merge gate reads it as an unfinished worktree state.

The board is exempt because the merge resets the worktree copy of the board to the base version and
the main-side row flips survive. A plan file carries no merge semantics: it holds the goal, the
steps and the verdict of one row. An uncommitted plan edit must not stop the other rows from
merging, and it must not be silently committed either.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m54s

## Steps

- [x] Extend `main_dirty()` in `scripts/merge-worktree.sh` so the pathspec excludes `docs/plans/**`
  next to `docs/kanban.md`. Every other tracked change in the main checkout keeps blocking the
  merge.
- [x] Add a case to `scripts/merge-worktree.test.ts`: an uncommitted edit to a tracked
  `docs/plans/*.md` file in the main checkout does not stop the merge, and the merge lands.
- [x] Add a case that an uncommitted edit to a tracked source file in the main checkout still
  reports `MAIN_DIRTY` and keeps the worktree.
- [x] Run `pnpm exec vitest run scripts/merge-worktree.test.ts` and
  `pnpm exec biome ci scripts/merge-worktree.test.ts scripts/merge-worktree.sh`.

## Stopping number

The plan-file case merges, and the source-file case still exits `MAIN_DIRTY`.

## Done when

- `pnpm exec vitest run scripts/merge-worktree.test.ts` prints a green suite that holds both new
  cases.
- `pnpm exec biome ci .` reports no new error.
- A branch merges into the main checkout while the main checkout holds an uncommitted plan edit.

## Result

Graded 2026-12-07 14:35 by the controller from the merged commit `7ab5b579` and the merge gate log.

**Change.** `main_dirty()` in `scripts/merge-worktree.sh` now reads:

```
git status --porcelain --untracked-files=no -- ':!docs/kanban.md' ':!docs/plans/**'
```

A tracked plan file with an uncommitted edit no longer stops a merge, and every other tracked change
in the main checkout still stops it.

**Tests.** `scripts/merge-worktree.test.ts` holds two new cases: a merge lands while the main
checkout holds an uncommitted plan edit and the edit stays uncommitted, and a source-file edit still
reports `MAIN_DIRTY` and keeps the worktree. The suite is 19 tests, green in the branch worktree and
in the merge gate.

**Merge history.** The compose merge failed in the guardrail on
`samples/sample1-tutorial/tests/pipe08-translate-mock.test.ts` ("expected [...] to have a length of
5 but got 6"). The same file is green standalone in the branch (7/7) and on main, and the branch
touches no pipeline code, so the guardrail red was the known load flake. The controller retried the
merge by hand. The first retry hit `MAIN_DIRTY` because a peer agent held an experiment edit in
`samples/sample2-practical/mt.json` (`llm.cache` false) in the main checkout; that edit is in-flight
work and was left alone. The retry waited for the main checkout to clear, then the gate ran green
and `7ab5b579` landed.

**Limit.** The exemption covers the board and the plan files only. Any other uncommitted tracked
change in the main checkout still blocks every merge, so a peer that edits a tracked sample config
in the main checkout stalls the queue until it restores the file.

<!-- provenance: row=6a37c65ef5b0 -->
