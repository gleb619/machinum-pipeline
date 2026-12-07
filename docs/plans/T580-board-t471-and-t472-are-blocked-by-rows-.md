# T580 — board: T471 and T472 still point at the deleted rows T466-T470, so the board reads as blocked by rows that no longer exist

## Keywords

Keywords: docs/kanban.md, at kanban add --blocked-by, at kanban lint, at kanban next

## Goal

Two rows carry `Blocked By` cells that point at rows the board no longer holds. T471 names T466.
T472 names T466, T467, T468, T469, T470 and T471.

The rows vanished after their work landed on `main`: the commits `bbda930e` (T466),
`8a211e60` (T467), `bee34e5a` (T468), `274f5a4d` (T469) and `0565094f` (T470) are all ancestors
of `main`. The rows were removed from the board, and the two references were left behind.

Nothing is deadlocked. `isUnblocked` in `select.js` ignores an unknown blocker ID on purpose, so
a stale reference never freezes the board. T472 still waits for T471, which is the real
dependency, and T471 waits for a peer branch that is in flight (`feat/t471`, worktree
`machinum-pipeline-t471`).

What remains is a board that reads as blocked by rows a reader cannot find. The repair clears the
dead references and keeps the live one.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 10m
Estimated: 2m37s

## Steps

- [ ] Confirm the premise before touching the board: `at kanban show T466` errors with "Task T466
  not found", `grep -E "T46[0-9]|T47[0-9]" docs/kanban.md` shows no such rows, and the five
  commits above are ancestors of `main`. Read `isUnblocked` in the `at` dist
  (`kanban/select.js`): an unknown blocker ID is skipped, so no row is frozen by the stale cells.
- [ ] Clear the dead reference on T471 with `at kanban add --id T471 --blocked-by "-"`. The `-` is
  the documented sentinel for "no blocker" and it clears the cell. The command never touches
  Status, so T471 stays Blocked and its peer branch keeps its claim.
- [ ] Keep the live dependency on T472 and drop the dead ones with
  `at kanban add --id T472 --blocked-by T471`. The command rewrites the whole cell and updates the
  reciprocal `Blocks` cell of T471, which already names T472.
- [ ] Verify the board: `at kanban lint` stays green, `at kanban show T471` shows
  `Blocked By: -` and `at kanban show T472` shows `Blocked By: T471`, and `at kanban next` still
  offers the same row as before the change.

## Stopping number

`at kanban lint` reports zero violations, and the two `Blocked By` cells name only rows the board
holds.

## Done when

- The two cells are cleared and the board change is on `main`.
- `at kanban lint` is green and `at kanban next` is unchanged by the edit.
- The peer worktree `machinum-pipeline-t471` and the branch `feat/t471` are untouched.
<!-- provenance: row=24c09fe17275 -->
