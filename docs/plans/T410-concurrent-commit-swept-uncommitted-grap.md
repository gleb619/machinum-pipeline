# T410 — Concurrent commit swept uncommitted GraphPane work

Status: **Planned**. New repo script + docs; no public API change.

## Keywords

Keywords: commit-scope,scripts/commit-scope.ts,staging scope,git diff --cached,docs/change-workflow.md,package.json commit:scope,scopeOf

## Goal

A commit must not carry work the committer did not write. The board row records the incident:
commit `e1c9ec6` swept this session's uncommitted GraphPane/expand/dialog work into a docs commit.

The repo cannot stop a sibling agent from running `git add -A`, but it can make the sweep visible before
the commit lands. The guard is a script the committer runs between staging and committing: it names the
scopes of the staged files and fails when a staged file leaves the scope the committer declared.

## Verified facts

- The repo has no commit-time guard today. `scripts/` holds the lint and gate scripts (ownership,
  file size, plan tracking) and nothing that inspects the git index.
- The change workflow document (`docs/change-workflow.md`, 113 lines) owns the COMMIT step of the
  state machine. That is where the guard is documented.
- `pnpm typecheck` ends with `tsc -p scripts`, so a new script under `scripts/` is typechecked by the
  root typecheck, and `scripts/*.test.ts` is picked up by the root vitest project
  (`vitest.config.ts` includes `scripts/**/*.test.ts`).

## Scope rule

The scope of a path is the first segment that identifies the owning unit:

| Path                          | Scope              |
| ----------------------------- | ------------------ |
| `packages/<name>/…`           | `packages/<name>`  |
| `samples/<name>/…`            | `samples/<name>`   |
| `docs/plans/…`                | `docs`             |
| any other path with a segment | that first segment |
| a root-level file             | `root`             |

A root file and `docs/kanban.md` share no scope, so a docs commit that also carries package work is
caught.

## Steps

- [ ] Add `scripts/commit-scope.ts`. Export the pure helpers `scopeOf(path)` and
  `stagedScopeViolations(files, expectedScopes)`, and add a CLI that reads the staged files from
  `git diff --cached --name-only`, prints the scope breakdown, and exits 1 when a staged file's scope
  is not in the expected list. Without `--expect` the CLI prints the breakdown and exits 0.
- [ ] Take the expected scopes from repeated `--expect <scope>` flags. A scope matches itself and its
  children, so `--expect packages/components` also covers `packages/components/src/…`.
- [ ] Add `scripts/commit-scope.test.ts` with unit tests: the scope table above, a staged set that
  stays inside one scope, a staged set that leaks into a second scope, and the root-file case.
- [ ] Add the `commit:scope` script to `package.json`: `tsx scripts/commit-scope.ts`.
- [ ] Document the check in `docs/change-workflow.md` in the COMMIT step: stage by scope, run
  `pnpm commit:scope --expect <scope>`, unstage anything it reports. Name the T410 incident.
- [ ] Run the gates: `pnpm exec biome ci . && pnpm lint:md && pnpm typecheck`. The new test must pass
  in the root vitest project.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Install a git `pre-commit` hook | The repo must not change the user's git config, and a hook cannot be enforced for every agent that touches the tree. |
| Fail whenever the staged set spans more than one scope | A dedup slice legitimately spans `core`, `cli`, `webui` and `mcp`. The committer declares the scopes; the guard only checks the declaration. |
| Check the unstaged tree instead of the index | The damage happens in the commit. The index is what lands. |

## Done when

- `pnpm commit:scope` exits 0 and prints the scope breakdown of the current index.
- `pnpm --filter=@mt/core exec vitest run` is not the gate here; the new test runs in the root project:
  `npx vitest run scripts/commit-scope.test.ts` exits 0.
- `pnpm exec biome ci .` exits 0.
- `pnpm lint:md` exits 0.
- `pnpm typecheck` exits 0.
- `grep -n "commit:scope" docs/change-workflow.md` prints the COMMIT-step paragraph.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 40m
Estimated: 11m18s
<!-- provenance: row=9e5726f587ba -->
