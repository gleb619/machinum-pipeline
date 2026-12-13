# T625 — core git.test.ts execGit status exits 128 under parallel turbo load

## Keywords

Keywords: packages/core/tests/engine/git.test.ts, execGit, git status exit 128, parallel turbo load, heavy-run lock

## Goal

`packages/core/tests/engine/git.test.ts:30` (`execGit status`) exits 128 under parallel turbo load and
passes 7/7 standalone. Name the cause with the captured stderr (index lock, missing repo, env), make the
test deterministic under load, and keep it fast.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Read `git.test.ts:30` and record what repo, cwd and env the `execGit status` call uses.
- [ ] Reproduce under load: `scripts/heavy-run.sh pnpm --filter=@mt/core exec vitest run tests/engine/git.test.ts` alongside a second heavy run; capture the exit-128 stderr.
- [ ] Fix the cause: give each case its own temp repo, or retry a transient `index.lock`, depending on the captured stderr.
- [ ] Add a regression test that runs two `execGit status` calls concurrently in the same fixture.

## Done when

- `pnpm --filter=@mt/core exec vitest run tests/engine/git.test.ts` passes 20 consecutive times.
- `scripts/heavy-run.sh pnpm test:heavy` exits 0.
<!-- provenance: row=e7d1b8f136a4 -->
