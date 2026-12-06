# T525 — board-referenced plan docs are untracked (docs/plans is gitignored)

## Keywords

Keywords: docs/plans, .gitignore, git add -f, plan files, at kanban lint, board

## Goal

`docs/plans/` is gitignored, so a plan file created by `at kanban add` never reaches the repo. The board
points at plan docs that no clone has:

```bash
grep -oE 'docs/plans/[A-Za-z0-9._-]+\.md' docs/kanban.md | sort -u \
  | while read -r p; do git ls-files --error-unmatch "$p" >/dev/null 2>&1 || echo "UNTRACKED: $p"; done
```

Measured 2026-12-06 on `main` (commit `8e4627c3`): 13 untracked plan docs — `T254`, `T255`, `T286`,
`T292`, `T311`, `T346`, `T363`, `T536`, `T538`, `T539`, `T540`, `T541` and `T546`. `at kanban lint` passes
locally because the files exist on disk, so the drift is invisible until a fresh clone.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Commit every board-referenced plan doc with `git add -f docs/plans/<file>.md` (the directory is
      gitignored, so a plain `git add` fails).
- [ ] Add `scripts/kanban-plan-files-tracked.test.ts`: parse `docs/kanban.md` for `docs/plans/...` paths
      and assert every one of them is tracked by git.
- [ ] Run `npx vitest run scripts/` and `at kanban lint`; both must be green.

## Done when

- The loop above prints nothing: every plan doc the board references is tracked.
- `scripts/kanban-plan-files-tracked.test.ts` fails when a referenced plan doc is untracked.
- `npx vitest run scripts/` and `at kanban lint` are green.

<!-- provenance: row=b639a0f37a1a -->
