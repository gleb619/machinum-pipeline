# Waypoint — the `git://` scheme

> Part of [the waypoint steering doc](../waypoint.md).

## Two modes, one scheme

`createGitSource` / `createGitTarget` (`packages/core/src/engine/git-inplace.ts`) dispatch on the
query params:

| Mode | Syntax | Behaviour |
|---|---|---|
| worktree | `git://./out?via=<inner>&branch=<b>&commit=on-close` | `via` (required) names any registered inner scheme (`jsonl`, `md`, `chapter`, …); the inner endpoint runs inside a worktree |
| in-place | `git://?inner=<endpoint>&commit=on-close` | The inner endpoint runs in the operator's **working tree**, no worktree and no branch switch; the target commits a scoped pathspec on close |
| slot hole | `git://?slot=<name>` | Definition-time placeholder only (no `via`/`inner`): [slot templates](../core/slots.md) replace it with `git://?slot=<name>&inner=<host endpoint>`. The stub throws if it ever runs. |

## Worktree mode (`git-worktree.ts`)

`GitWorktreeSource` / `GitWorktreeTarget`:

- use `createWorktree()` / `removeWorktree()` from `@mt/core/engine/git-worktree`; target calls
  `autoCommit()` in `close()` when `commit=on-close`
- On close with `commit=on-close`, `mergeWorktreeToMain()` rebases the worktree branch onto the
  base branch **inside the worktree** (base history never rewritten), then fast-forwards the base
  branch in `repoRoot` only if it is the checked-out branch with a clean tracked tree — the
  operator's checkout is never switched. Base branch auto-detection: `origin/HEAD` →
  `init.defaultBranch` → repoRoot's current branch; overridable via `?base=<name>`. A skipped
  merge leaves the mt branch unmerged and surfaces a run warning (`logger.warn`) naming it (T170)

## In-place mode (`git-inplace.ts`)

Exists for slot templates: the wrapper never relocates IO, so the host writes its normal paths and
the run leaves a git trace.

- **Source** is a pure passthrough over the inner source. An optional `?ref=<rev>` read from a
  git ref is deferred.
- **Target** opens the inner target, writes through it, and closes it first; then commits. It
  never switches branches: a `?branch=` that differs from HEAD is reported as a run warning and
  the commit lands on the current branch.
- **Commit scope** is the inner target's resolved output root as a pathspec relative to the git
  toplevel — never `git add -A`. Alias endpoints are expanded first; `md://`-style directory
  targets cover their subdirectories (a directory pathspec is recursive); pre-staged and
  unrelated WIP stay out. Paths resolve against `project.root`, so a monorepo subdir commits
  `samples/sample2-practical/chapters`, not `chapters`.
- **Message order:** last written envelope's `meta.commitMessage` > `?message=` >
  `mt(<pipelineId>): <n> envelopes [run <runId>]`.
- **No git / not a repo:** `?onNoGit=journal` (default) appends one row
  `{ ts, runId, pipelineId, target, count, message }` to `<project.root>/.mt/history.jsonl`
  atomically (one `O_APPEND` write per row) and the run stays green; `?onNoGit=fail` throws at
  `open()` with the underlying cause. A failed `git add`/`commit` (gitignored output, hooks)
  warns + journals, never fails the run.
- The Runner detects in-place mode (`isInplaceGitUri`) and skips its own whole-project
  `commit=on-close` handling — the wrapper already committed a scoped pathspec, and a second
  commit would sweep unrelated WIP.
- Both modes implement `lifestyle: 'resumable'`.

## Runner auto-commit (`commit=on-close`)

- On Target close the Runner calls `autoCommit(projectRoot, undefined, [outputPath])` — it
  stages **only the target's output path** (git pathspec commit), never `git add -A`, so
  unrelated WIP edits and untracked files (e.g. `.env`) stay out of the commit (T169)
- Output path derives from the target URI via `resolveWaypointPath` semantics
  (`uri.path || uri.host`, `waypoint.<scheme>.defaultFolder` for bare filenames); directory
  targets match recursively. Alias endpoints are expanded before the check.
- In-place `git://` targets opt out of this path and commit themselves (above).
