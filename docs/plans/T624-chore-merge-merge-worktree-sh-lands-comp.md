# T624 — chore(merge): merge-worktree.sh lands compose checkpoint subjects on main

## Keywords

Keywords: scripts/merge-worktree.sh, at compose, commit subject, conventional commits, docs/change-workflow.md

## Goal

`at compose` checkpoints the agent's work with a commit whose subject is
`wip(feat/tNNN): checkpoint before rebase onto main`. `scripts/merge-worktree.sh` amends only the
`docs/kanban.md` copy, and it amends with `--no-edit`. The `wip` subject therefore survives the
fast-forward and reaches `main`.

Evidence: `2026-12-11`, T582 merge, commit `e8cb3b87` on `main`.

`main` carries conventional commits. A `wip(...)` subject breaks that rule and hides the change
from a `git log --oneline` reader.

The fix rewrites the subject at merge time. The `at`-side cause is filed as feedback `ba6f8881`:
compose should not create `wip` subjects.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [x] Measure the defect: `git log --oneline main | grep '^.*wip(feat/'` lists the landed subjects.
- [x] Add a rewrite step to `scripts/merge-worktree.sh`, before the fast-forward. The step reads the
  branch HEAD subject. A subject that matches `wip(<branch>): checkpoint before rebase onto main`
  becomes `chore(<task>): compose work from <branch>`, where `<task>` comes from the branch name
  (`feat/t582` → `t582`). Every other subject stays unchanged.
- [x] Keep the rewrite inside the existing rebase-and-amend flow. The board copy reset still runs
  after it, so the tree stays clean and the fast-forward still succeeds.
- [x] Add a test for the rewrite. The repo has a guardrail test suite for `scripts/`; cover both the
  matching subject and a subject that must stay untouched.
- [x] Verify: run the merge script against a scratch branch with a `wip(...)` subject and check the
  merged commit subject. Run `pnpm exec vitest run scripts/` and the guardrail test.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Amend the subject on `main` after the merge | Rewrites published history. Not allowed without the user asking. |
| Fix only the `at` side | The feedback entry helps, but the repo still needs a guard. Both sides change. |
| Drop the `wip` prefix only | The subject then reads `feat/t582: checkpoint before rebase onto main`, which still names a checkpoint that no longer exists. |

## Done when

- A merge of a `wip(feat/tNNN): ...` branch lands a commit with a conventional subject.
- A merge of a branch with a normal subject keeps that subject.
- The new test passes and the repo guardrail tests pass.
<!-- provenance: row=5ba7d536acf9 -->
