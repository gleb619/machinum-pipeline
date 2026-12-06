# T565 — kanban-loop PREPARE: staged plan files make main dirty, so every merge fails MAIN_DIRTY

## Keywords

Keywords: docs/kanban-loop.md PREPARE, scripts/merge-worktree.sh main_dirty, docs/plans gitignore, git add -f, commit

## Goal

T561 added `git add -f <plan file>` to loop PREPARE. A staged-but-uncommitted plan file counts as a
tracked change for `main_dirty()` in `scripts/merge-worktree.sh`, so the next merge exits
`MAIN_DIRTY`. Observed 2026-12-06: the T562 merge failed this way after the loop staged three plans.

The plan file must be committed, not only staged. A commit also makes the T525 guard honest: a
clone receives the plan only when the file is in history.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 15m
Estimated: 3m45s

## Steps

- [ ] In `docs/kanban-loop.md` PREPARE, replace `git add -f <plan file>` with a step that stages and
  commits the plan: `git add -f <plan file> && git commit -m "chore(kanban): track <ID> plan"`.
- [ ] Apply the same rule in REVIEW for a plan file created outside the loop, so a foreign plan also
  lands in history before the next merge.
- [ ] Add a sentence to the PREPARE note: a staged plan without a commit makes the next merge exit
  `MAIN_DIRTY`.

## Done when

- `grep -n 'chore(kanban): track' docs/kanban-loop.md` prints the PREPARE step.
- `git status --porcelain --untracked-files=no -- ':!docs/kanban.md'` prints nothing right after
  PREPARE finishes.
- `npx vitest run scripts/kanban-plan-files-tracked.test.ts` passes.
<!-- provenance: row=e17fa5dfa69a -->
