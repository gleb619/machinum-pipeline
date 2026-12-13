# T627 — two heavy runs in one worktree clobber dist and break the annotation manifest test

## Keywords

Keywords: vitest dist clobber, annotation manifest drift test, packages/webui tests, turbo build --filter, heavy-run lock, worktree

## Goal

Two concurrent heavy runs in one worktree `rm -rf dist` at the same time, and the webui annotation
manifest drift test then fails. Make the manifest test independent of a concurrent build, or serialize
the dist writers, so one run can never observe another run's half-built `dist`.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [x] Locate the annotation manifest drift test and record which `dist` path it reads and which command writes it.
- [x] Reproduce: start two heavy runs in one worktree, capture the failing assertion and the dist state at failure.
- [x] Fix the cause: build into a private output for the test, or take the shared heavy lock around the build step the test depends on.
- [x] Add a regression check that runs the manifest test while a second build writes `dist`.

## Done when

- The drift test passes while a concurrent `pnpm build` runs in the same worktree.
- `scripts/heavy-run.sh pnpm test:heavy` exits 0.
<!-- provenance: row=1730eb0ed98d -->

## Result

- The drift test (`packages/webui/tests/api/annotations.test.ts`) imports
  `packages/{core,waypoint,tools,filters,cli}/dist`; `turbo build` writes them and its `clean`
  task (`rm -rf dist`) deletes them.
- Root cause: two heavy runs in one worktree share `HEAVY_SLOTS=2`, so one run's `clean` deletes
  `packages/*/dist` while the other run's drift test imports it. Reproduced: removing
  `packages/core/dist` during the test body fails the drift assertion with a module error.
- Fix: `scripts/heavy-run.sh` holds a per-worktree `flock` (keyed by the git toplevel) for the
  whole command, on top of the global CPU slots. Two heavy runs in one worktree serialize;
  different worktrees still run in parallel. `HEAVY_SERIALIZE_WORKTREE=0` disables it.
- Regression: `scripts/heavy-run.test.ts` asserts same-worktree runs do not overlap and
  different-worktree runs do.
- Verified: concurrent `scripts/heavy-run.sh pnpm build` and
  `scripts/heavy-run.sh pnpm --filter=@mt/webui exec vitest run tests/api/annotations.test.ts`
  both exit 0, drift test 8/8. `pnpm exec vitest run` (scripts, 25 files / 171 tests) passes.

