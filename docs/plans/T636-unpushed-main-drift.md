# T636 — local `main` is 297 commits ahead of `origin/main`, which has not moved since 2026-12-05

## Keywords

git, push policy, origin main, drift, release, gate, ci:local, main green

## Goal

Measured 2026-12-13 14:05 by the controller:

```
$ git log -1 --format='%ci %h %s' origin/main
2026-12-05 18:06:10 +0500 1a6e280a feat(translate): re-ask a block entry that lost content (T61)
$ git rev-list --count origin/main..HEAD
297
$ git rev-list --count HEAD..origin/main
0
$ git ls-remote origin main
1a6e280ae84009568b1f63add804220913fe1647\trefs/heads/main
```

`ls-remote` agrees with the local ref, so this is not a stale fetch: the remote really is eight days
behind. The branch is a pure fast-forward (0 behind), so nothing blocks a push except the rule that
`main` is published only when green on the exact commit being pushed.

The gate was run on `b656e240` and passed all three steps — `pnpm typecheck` rc 0, `pnpm test` rc 0
(`Test Files 23 passed`, `Tests 159 passed` in the tail; the full run covers the workspace), and
`pnpm ci:local` rc 0 with `wrkflw-guard[full] ... RESULT=GREEN`. A peer commit (`078269cd`,
authored 2026-12-09) then landed on top while the gate was running, so `HEAD` is one commit past the
verified one and the push was held.

This row exists because an unpushed `main` is invisible work: the loop keeps committing verified
fixes that no other machine can build on, and "green on that exact commit" is the only thing standing
between this and a published main.

## Time

Planned: 1h

## Steps

- [ ] 1. Confirm nothing else is in flight in this repo: `pgrep -af 'merge-worktree|compose --loop'`,
  `at status`, `git status --porcelain`. A push that lands mid-merge is how a peer's WIP becomes
  part of a release.
- [ ] 2. Re-gate the exact `HEAD` that will be pushed, capturing rc without a pipe:
  `bash scripts/heavy-run.sh bash -c 'pnpm typecheck; pnpm test; pnpm ci:local' > /tmp/mt-gate.out 2>&1; rc=$?`.
  Green means rc 0 for each of the three, not just the last.
- [ ] 3. Read `git rev-parse --short HEAD` immediately before and after the push, and read the push's
  own `a..b main -> main` line. If `HEAD` moved between step 2 and step 3, repeat step 2.
- [ ] 4. After the push, prove the remote equals local: `git ls-remote origin main` equals
  `git rev-parse HEAD`, and `git rev-list --count origin/main..HEAD` is 0.
- [ ] 5. Record the range pushed (first and last commit) in `docs/kanban.md`'s row note and in the
  session's run doc, because a 297-commit push is the one event nobody can reconstruct from the
  branch afterwards.

## Stopping number

`git rev-list --count origin/main..HEAD` prints `0` with the gate green on the pushed sha. If any of
the three gate steps is red at `HEAD`, stop and file the failure — a red `main` on the remote is worse
than an unpushed commit.

## Done when

The remote tip equals local `HEAD`, the three gate rcs are quoted beside the pushed sha, and the
unpushed span (2026-12-05 -> today) is written down.

## Rules

No rebase, no reset, no force. Plain `git push origin main` from a fast-forward state only. If the
push is refused for a non-fast-forward, stop and report: another machine has pushed, and the
reconciliation is the owner's call.
