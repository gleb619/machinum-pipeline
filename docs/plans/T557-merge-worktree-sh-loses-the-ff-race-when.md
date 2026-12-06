# T557 — merge-worktree.sh loses the ff race when another merge lands during its guardrails

## Keywords

Keywords: scripts/merge-worktree.sh, ff-merge race, rebase_onto_base, BASE_HEAD recheck, --wait, concurrent merges

## Goal

`scripts/merge-worktree.sh` rebases the branch onto the base, then runs guardrails for 5-10 minutes, then fast-forwards main. When a second merge lands on main during the guardrails, the ff-merge fails with `fatal: Not possible to fast-forward` and the whole run is wasted. Observed on T543 (attempt 3): T555 merged mid-gate. Two worktree merges ran concurrently; the script has no mutual exclusion.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] In `scripts/merge-worktree.sh`, record `BASE_HEAD` after `rebase_onto_base` and re-check it after the guardrails; when it moved, rebase again and re-run the guardrails, at most twice.
- [ ] Emit a distinct signal (`MERGE_RETRY` / `MERGE_RACE`) so the caller can tell a race from a real failure.
- [ ] Add a script test under `scripts/` that simulates a base advance between the post-rebase check and the ff-merge and asserts the script retries instead of failing.
- [ ] Keep the existing `--wait` main-dirty behavior unchanged.

## Done when

- The new script test fails on the old script and passes with the change.
- `bash scripts/merge-worktree.sh --no-guardrails <clean worktree> <branch>` still merges a branch that sits one commit ahead of main.
<!-- provenance: row=32dd9a448299 -->
