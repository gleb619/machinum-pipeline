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

- [ ] Locate the annotation manifest drift test and record which `dist` path it reads and which command writes it.
- [ ] Reproduce: start two heavy runs in one worktree, capture the failing assertion and the dist state at failure.
- [ ] Fix the cause: build into a private output for the test, or take the shared heavy lock around the build step the test depends on.
- [ ] Add a regression check that runs the manifest test while a second build writes `dist`.

## Done when

- The drift test passes while a concurrent `pnpm build` runs in the same worktree.
- `scripts/heavy-run.sh pnpm test:heavy` exits 0.
<!-- provenance: row=1730eb0ed98d -->
