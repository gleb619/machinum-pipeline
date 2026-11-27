# T452 — design(webui): git-backed project history — read-only API + drawer

## Keywords

Keywords: webui, history, git, studio, api, packages/webui/server/routes/api, packages/components/src/components/HistoryDrawer.vue

## Goal

Read-only git history for the served project, exposed as `/api/history/*` so the studio **History**
drawer (shell: T455) can show branch + working-tree status, per-file commit lists, per-file diffs, one
commit's file list, and the branch list — never mutating the repository. When the project is not inside
a git work tree, or history is switched off, every route answers `{ available: false, reason }` with
HTTP 200 and the drawer falls back to the T454 snapshot tab.

## Status

Design finished in this document. **No code and no endpoint ships yet**: five new public endpoints hit
the API-change gate (AGENTS.md → "API-change gate"), so implementation waits for explicit approval of
the contract in "Route contract" below. Every question the brief left open is answered here as a
decision (D1…D16) with the measurement that backs it (Evidence log).

## Time

Planned: 3h
Estimated: 3h

## Terms and name collisions

Three different "history" concepts already exist; this task adds a fourth and must not be confused:

| Name | What it is | Owner |
|---|---|---|
| `.mt/history.jsonl` | run journal written by the `git://?inner=` in-place Target when git cannot commit | `packages/core/src/engine/git-inplace.ts:50` (`GitHistoryEntry`), documented in `docs/SKILL.md:209` |
| `.history/` | content-addressed file snapshots for projects without git | T454 (`docs/plans/T454-snapshot-history.md`) |
| tool-run history | cached `POST /api/tools/run` results, diffed in the Tool drawer | `packages/components/src/lib/tool-run-cache.ts`, T455 consumes it |
| **git history (this task)** | read-only view of the repository the project lives in | `/api/history/{status,commits,diff,commit,branches}` |

The drawer tab names (`Git`, `Snapshots`) stay as T455 shipped the stub
(`packages/components/src/components/HistoryDrawer.vue:27-40`).

## Decisions

### D1 — a webui-local git runner, not `@mt/core`'s `execGit`

`execGit` (`packages/core/src/engine/git.ts:14`, re-exported at `packages/core/src/index.ts:543`) is the
write-path helper for Targets: it takes no `timeout`, no `maxBuffer`, no env, and folds every failure
into an exit code. A request-serving endpoint must bound both time and memory and must harden the child
env (D4), so `packages/webui/server/utils/git-history.ts` owns its own `runGit(argv)` built on
`promisify(execFile)`, the same shape already used by the capability probe
(`packages/webui/server/utils/capabilities.ts:4,22`). No new dependency; `simple-git` is not in the
workspace and is rejected (a parser dependency in the request path buys nothing over `--porcelain=v2`).

Ownership stays legal: this is not a Tool (those live in `packages/tools/src`), it is a server util
(AGENTS.md → "Package ownership").

### D2 — `cwd` is the project root; every call carries a scoping pathspec

`git -C <projectRoot> …` where `projectRoot` comes from `serveRootOf(event)`
(`packages/webui/server/utils/sync-root.ts:22`), the same value `resolveDeclaredPipeline()`
(`packages/webui/server/utils/declared-pipeline.ts:39`) resolves against.

Scoping is **mandatory**, not cosmetic: an unscoped `status --porcelain=v2 --branch` run from a project
subdirectory reports the whole repository and prints sibling paths as `../sibling/other.ts`
(Evidence E6) — a sibling project's dirty state would leak into this project's badge. With `-- ':(literal).'`
the same call reports only project paths (E6). For a single file the pathspec is the declared file
project-relative (D3/D5).

### D3 — pathspec syntax: `:(literal)<project-relative>`, or `:/` + repo-relative; never `:(top,literal)`

Measured on git 2.50.1 (E6, E11, E20):

| Form (cwd = project root) | Result |
|---|---|
| `:(literal)pipelines/pipe01.ts` | matches, glob chars inert — **use this** |
| `:/proj/pipelines/pipe01.ts` | matches (repo-root-relative magic) |
| `pipelines/pipe01.ts` | matches, but `*?[` in a filename is read as a glob |
| `:(top,literal)/proj/pipelines/pipe01.ts` | **silently matches nothing** — banned |

`--follow` accepts exactly one pathspec: two of them abort with `fatal: --follow requires exactly one
pathspec`, exit 128 (E2). The builder therefore emits one pathspec always.

### D4 — fixed global argv and a hardened child env

argv always starts `['-C', projectRoot, …globals…, '--no-pager', <subcommand>, …]` (`--no-pager` must sit
**before** the subcommand — E15). Globals, each one neutralizing a real user config (E11, E13, E14):

```text
-c core.quotepath=false      # else UTF-8 paths come back as "proj/\321\204…", which the parser cannot read
-c diff.noprefix=false       # else `--- a/x`/`+++ b/x` become `--- x`/`+++ x` and hunk parsing breaks
-c status.relativePaths=true # else porcelain-v2 paths turn repo-relative (they default to cwd-relative)
--no-ext-diff --no-textconv  # ignore diff.external / diff.textconv (verified ignored with them, E14)
--no-color
```

env for every call: `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `GIT_PAGER=cat`, plus the inherited
`process.env` (no `HOME` rewrite at runtime — the user's config is respected except where D4 pins it).
`LC_ALL` is deliberately **not** overridden at runtime (only the probes used it): all parsing is machine
format, and overriding it would change `git`'s path collation for the caller.

### D5 — detection is one `rev-parse` call; availability is a reason enum

```text
git -C <root> rev-parse --show-toplevel --is-inside-work-tree --show-prefix \
                       --absolute-git-dir --is-shallow-repository
```

Five lines, in that order (E1). `--is-inside-work-tree` must be `true` (bare repo → `false` →
unavailable); `projectPrefix = relative(repoRoot, projectRoot)` (`''` when the project root **is** the
repo root; `--show-prefix` is kept only as the cross-check, it returns `proj/` with a trailing slash).
`--absolute-git-dir` feeds the cache fingerprint (D14) — `rev-parse --git-path index` is rejected because
it returns `../.git/index`, relative to `cwd` (E1). A separate cached `git --version` probe (60 s TTL,
`capabilities.ts:5,22` pattern) distinguishes `git-missing` (`ENOENT`) from a repo problem.

`reason` enum, all with HTTP 200: `git-missing` · `not-a-repo` (exit 128 `fatal: not a git repository`,
E10) · `bare-repo` · `disabled` (`MT_HISTORY=off`) · `mode-snapshot` (`settings.history.mode=snapshot`) ·
`timeout` · `failed`.

### D6 — `status` costs two calls, and gets ahead/behind from porcelain v2 headers

```text
git -C <root> … 'status' '--porcelain=v2' '--branch' '--untracked-files=normal' '--' ':(literal).'
git -C <root> 'for-each-ref' '--format=…' 'refs/heads' 'refs/remotes'
```

The header lines carry everything the drawer's top row needs (E5, E7, E8):

| Line | Field |
|---|---|
| `# branch.oid <sha>` | `head`; the literal `(initial)` means **unborn HEAD**; `(detached)`-style omissions handled via `branch.head` |
| `# branch.head main` / `(detached)` | `branch` (null when detached — verified: `(detached)`, and `rev-parse --abbrev-ref HEAD` gives the useless `HEAD`, E9) |
| `# branch.upstream origin/main` | `upstream`; absent when none configured |
| `# branch.ab +1 -0` | `ahead`/`behind`; **absent when there is no upstream** → both `null`. A separate `rev-list --left-right --count @{upstream}...HEAD` is rejected: it exits 128 `fatal: no upstream configured for branch 'main'` (E2, E7) |

Entry lines: `1 <XY> …` / `2 <XY> …` (changed), `u <XY> …` (unmerged), `? <path>` (untracked), `!`
(ignored, never requested). `dirty.staged` = `XY[0] !== '.'`, `dirty.modified` = `XY[1] !== '.'`,
`dirty.conflicted` = `u` lines, `dirty.untracked` = `?` line count — with `--untracked-files=normal` a dirty
directory collapses into one `? dir/` entry while `--untracked-files=all` lists each file inside it (E16);
the contract pins `all` so the count matches the drawer's file list. `shallow` comes from D5's probe
(`--is-shallow-repository`, measured `true` in a `--depth 1` clone, `false` in a full one, E21).
One more rule from E19: a **gitlink** entry (mode `160000`, `XY = .M` when the submodule HEAD moved) is
counted in neither `staged` nor `modified` — it is reported as `dirty.submodules` instead, because "the
submodule's own commit changed" is not a local edit the drawer can offer to diff.

### D7 — ref lists use literal separator bytes in `--format`, never `%x1f`

`for-each-ref --format` does **not** expand `%x1f`/`%x1e` — it printed them verbatim (E17, E22), unlike
`log --format`, which does. Decision: build the format string in TypeScript with real `\u001f`/`\u001e`
characters, which git passes through correctly in both commands (E17). Atoms:
`%(refname)`, `%(objectname)`, `%(HEAD)` (a `*` for the current ref, a single space otherwise — E22),
`%(upstream:short)`. `%(upstream:track,posix)` is rejected — `fatal: unrecognized %(upstream) argument`
(E7); ahead/behind for other branches is out of scope (D6 covers the current branch).

### D8 — commits: `log`, `--follow` for one file, `limit+1` for `hasMore`

```text
git -C <root> --no-pager log [--follow] -n <limit+1> \
  --format=%H\u001f%h\u001f%an\u001f%ae\u001f%aI\u001f%D\u001f%s\u001f%P\u001e \
  --end-of-options <rev> -- <pathspec>
```

`<rev>` = `ref`-resolved sha, `HEAD`, or `<before>~1` (pagination, see below); `<pathspec>` = the declared
file (`--follow` on) or `:(literal).` for whole-project history (`--follow` off, D3). Verified: scoped
`log` on a renamed file returns only the post-rename commits, and adding `--follow` returns the
pre-rename ones too — 2 vs 3 commits (E3). The same holds when the pathspec carries magic: `--follow` +
`:(literal)pipelines/pipe02.ts` → 3 commits, without `--follow` → 2 (E20). So `--follow` is on by default
for a single file: it is the behavior a reader expects from "history of this pipeline".

`%D` (ref decoration) is kept verbatim as `refs` — evidence shows `HEAD -> main, feature/x` (E18) — the UI
renders it as an opaque badge string and never parses it. `parents` (`%P`) is space-split.

Pagination: `before=<sha>` starts at `<sha>~1`, so the last row of a page is not repeated. `<sha>~1` of a
root commit fails (`rev-parse --verify --quiet <root>~1` → exit 1, E7), so the route probes it first and
answers `{ commits: [], hasMore: false }` instead of a 500. `hasMore` = the `limit+1`-th record exists;
it is dropped from the payload. Unborn HEAD is detected from D6 (no `log` call at all — `log` on an unborn
branch exits 128 `fatal: your current branch 'main' does not have any commits yet`, E8).

### D9 — diff: one `numstat` call to classify, one `unified` call for the body

```text
git -C <root> --no-pager diff --no-ext-diff --no-textconv --no-color -M --numstat \
  --end-of-options <from> [<to>] -- <pathspec>
git -C <root> --no-pager diff --no-ext-diff --no-textconv --no-color -M -U3 \
  --end-of-options <from> [<to>] -- <pathspec>
```

Rules, all measured:

* `<to>` omitted → working tree vs `<from>` (E18 shows `HEAD` + worktree: it includes unstaged edits).
  `to=worktree` is the default; `from` omitted means "`<to>`'s first parent, or the empty tree for a root
  commit" — D10's rule applies here too.
* `numstat` line `- <TAB> - <TAB> path` ⇒ binary: `{ binary: true, hunks: [] }`, and the second call is
  skipped (E8, E11). `0<TAB>0` with a `{old => new}` path ⇒ a pure rename (E4).
* No output at all ⇒ `{ empty: true, stats: { added: 0, removed: 0 } }` — the drawer's "this commit does
  not touch this file" state.
* The second call's body is parsed line by line: `@@ -a,b +c,d @@ <context>` opens a hunk; ` `/`+`/`-` set
  `kind` with running `oldLine`/`newLine` counters; `diff --git`, `index`, `new file mode`,
  `deleted file mode`, `rename from/to`, `---`, `+++` are consumed as headers, never as content. Verified
  shapes include `--- /dev/null` + `@@ -0,0 +1,2 @@` for a root commit's added file (E8), which the
  counter handles (no `oldLine` on added rows).
* For a root commit the route uses `show` instead of `diff` (there is no `<from>` object):
  `… 'show' '--format=' '--no-ext-diff' '--no-textconv' '--no-color' '-M' '--unified=3' '--end-of-options' <sha> '--' <pathspec>`
  — verified output structure identical to a `diff` body (E8).
* For a merge commit `show`/`--numstat`/`--raw` print **nothing** (verified, E8), so the parent-diff form
  `diff <sha>^1 <sha>` is used instead — verified to return `1 0 proj/pipelines.ts` (E8).

### D10 — commit detail: `show --raw` for status, `show --numstat` for line counts

`--raw` and `--numstat` are mutually exclusive diff formats (whichever is last wins), so two calls,
merged by path:

```text
git -C <root> --no-pager show '--format=%H\u001f%an\u001f%ae\u001f%aI\u001f%B\u001e' --raw -M --end-of-options <sha> -- ':(literal).'
git -C <root> --no-pager show '--format='            --numstat -M --end-of-options <sha> -- ':(literal).'
```

Verified shapes: `--raw` gives the status letter and rename pairing, `--numstat` gives
`<added>\t<removed>\tpath` and `-\t-\tpath` for binary (E4, E8). Merge commits fall back to
`diff <sha>^1 <sha>` for both calls (D9). Paths are normalized per D11; `files[].status` carries
git's letter (`A M D R C T U`).

### D11 — one path convention: project-relative POSIX, everywhere

| Source | Raw shape (cwd = project root) | Response |
|---|---|---|
| `status --porcelain=v2` | `файл.ts`, `new.txt` (cwd-relative) | as-is |
| `diff`/`show` `--numstat`, `--raw` | `proj/pipelines/pipe01.ts` (repo-root-relative) | strip `projectPrefix + '/'` |
| `diff` `--- a/`/`+++ b/` headers | `a/proj/pipelines/pipe01.ts` | headers are not surfaced; only `@@` counters and text |

No response ever carries an absolute filesystem path except `repoRoot` in `/status`, which follows the
existing precedent of `GET /api/pipelines/explain` (`project.root`,
`packages/components/src/lib/explain-api.ts:59`). `shortSha` is derived server-side as `sha.slice(0, 7)`
rather than trusting `%h`: `-c core.abbrev=8` changed `%h` to 8 characters in the probe (E14), and a
contract must not depend on a user's config.

### D12 — budgets: 5 s per call, 8 MiB buffer, 2 000 hunk lines

`timeout: 5_000` per child process. **The inherited `maxBuffer: 1 MiB` is wrong**: a 60 000-line diff at
1 MiB killed the child and produced `exit=ERR_CHILD_PROCESS_STDIO_MAXBUFFER` — not a truncated diff but
an error (E9). Decision: `maxBuffer: 8 MiB`, parse cap 2 000 lines → `truncated: true`; the residual
`ERR_CHILD_PROCESS_STDIO_MAXBUFFER` (a diff above 8 MiB) maps to
`{ available: true, truncated: true, tooLarge: true, hunks: [] }`, still HTTP 200 — a large file is a
legitimate state, never a 500 and never a toast.

Call budget per route: status 2 (+1 cached version probe), commits 1–2, diff 2, commit 2–3, branches 1.
All calls inside one route run concurrently with `Promise.all` except the `numstat`→`unified` pair, where
`numstat` can save the second call (binary, D9).

### D13 — validation; user input never reaches git as an option

* sha/`before`: `/^[0-9a-f]{7,40}$/i`, normalized to lowercase; a 7–39-char prefix is expanded only
  after `rev-parse --verify --quiet <sha>^{commit}` succeeds (exit 1 + empty stdout for an unresolvable
  object, E23). Failure is **404** `ref not found`, a malformed parameter is **400**.
  One trap: the regex also accepts the **null sha**, and `rev-parse --verify --quiet 0{40}` exits **0**
  while echoing it back (E23) — the route therefore rejects `/^0{40}$/` (and any all-zero prefix) as
  `400 invalid sha` before the verify call, or `/api/history/commit?sha=0000…` would answer with a
  half-empty `200` body instead of an error.
* branch/ref names: never interpolated into argv. The route resolves `?ref=` through the `for-each-ref`
  map (D7) to a sha and passes only that sha. An unresolvable name is 404.
* `--end-of-options` sits before every revision slot. Verified defense: an option-looking revision
  (`--numstat`) reaches git anyway as a revision and dies with
  `fatal: option '--numstat' must come before non-option arguments` (exit 128, E10) — mapped to 400, and
  unreachable in practice because the regex rejects it first.
* `limit` clamped `1…100` (default 30); `declared` goes through `resolveDeclaredPipeline()`
  (`declared-pipeline.ts:39`) so the client never supplies a filesystem path; errors render through
  `sendJsonError()` (`declared-pipeline.ts:77`) keeping the existing 400/404/500 table.
* No shell, no `execSync`, no string argv concatenation: argv is an array built by one module-private
  template per route.
* Auth is inherited, not new: every `/api/*` route already sits behind the serve bearer
  (`packages/webui/server/middleware/serve-auth.ts:26-33`, `packages/webui/server/standalone.ts:191`), with
  `GET /api/health` the only exempt path. History adds no unauthenticated surface.

### D14 — cache: fingerprint on HEAD + index mtime; ETag/304; in-flight dedupe, no stale-while-revalidate

```text
key   = sha256(projectRoot | repoRoot | headSha | indexMtimeMs | route | normalizedQuery)
ETag  = "<key>"   (strong), Cache-Control: private, max-age=0, must-revalidate
```

`headSha` from D5/D6 (`null` when unborn); `indexMtimeMs` = `stat(join(absoluteGitDir, 'index'))` — a
`git add` or a checkout rewrites it, so staged state and diffs invalidate without a TTL wait (E12 proves
the mtime stays put under reads, E13 proves it moves under a write). TTL is a
backstop only: 2 s for `status`/`branches` (a save edits the work tree without touching HEAD or the
index), 30 s for `commits`/`diff`/`commit`. An LRU of 64 entries per project, in memory, keyed with
`projectRoot` first so the `x-mt-project` header selector (`sync-root.ts:22`) cannot mix projects.

`If-None-Match` → bodyless `304`, reusing the graph route's matcher verbatim
(`packages/webui/server/routes/api/pipelines/graph.ts:28-31,41`). Concurrent identical requests share one
child process through an in-flight map, like `pipeline-graph-cache.ts:79-80,131-135`.

**Deviation from the inherited brief** ("a background revalidation must never block the drawer"): no
stale-while-revalidate. That pattern exists for graphs because a rebuild imports a TS module — the dev
`tsx` loader re-resolves the module on every call, "~2 s" (`pipeline-graph-cache.ts:83`) — while a git child
costs milliseconds, so SWR would add a state machine for a gain nobody measures. Cold keys block, warm
keys answer from cache.

### D15 — config: `MT_HISTORY` plus the T454 `settings.history.mode` key, read by one shared util

`packages/webui/server/utils/history-mode.ts` owns `resolveHistoryMode(): 'auto' | 'git' | 'snapshot' | 'off'`:
`MT_HISTORY` (`on`|`off`, default `on`) wins over `mt.json -> settings.history.mode`
(the key T454 defines, `docs/plans/T454-snapshot-history.md`, "Config"). T452 implements only the
`off` / `git` / `auto` outcomes — `auto` detects per D5, `snapshot` yields
`{ available: false, reason: 'mode-snapshot' }` and leaves the drawer to T454. T454 must reuse this util
instead of re-reading the key; that keeps one precedence rule for both tabs.

This adds a public config key + env var, so it is part of the same approval (D16 note and "Approval").

### D16 — surface, layout, and the docs that must move together

Five `GET` routes under `/api/history/`, all in `packages/webui/server/routes/api/history/`:

```text
packages/webui/server/routes/api/history/
├── status.ts     # GET /api/history/status
├── commits.ts    # GET /api/history/commits?declared=&ref=&before=&limit=
├── diff.ts       # GET /api/history/diff?declared=&from=&to=
├── commit.ts     # GET /api/history/commit?sha=
└── branches.ts   # GET /api/history/branches
```

Nitro file-routing serves them in `pnpm dev` with no registration; `mt serve` and the Bun binary need
five explicit mounts in `createBackendApp` next to the existing ones
(`packages/webui/server/standalone.ts:200-203` pattern, router closed at `:225`) — h3 `router.use`
matches the exact path, so one line per route, no prefix trick.

Server side splits into three files so each stays under the 300-line TS size gate
(`scripts/lint-file-size.ts:52-60`, warn at 300): `utils/git-history.ts` (argv builders + `runGit` +
cache), `utils/git-parse.ts` (porcelain/log/numstat/unified parsers), `utils/history-mode.ts` (D15).
Client side is T455's `lib/history-api.ts` with locally declared interfaces — `@mt/components` has no
`@mt/core` dependency (only `splitpanes` + `vue`, `packages/components/package.json:11-14`) and already
redeclares server shapes (`packages/components/src/lib/explain-api.ts:1-52`); that convention stays.

Docs that must change with the implementation: `MT_HISTORY` row in the env table
(`docs/steering/tech.md:143` neighbours `MT_AGENT_WEB`), a new `docs/steering/webui/history.md` sub-page
plus a route-tree line in `docs/steering/webui.md:9-50` — **not** prose inside `webui.md`, which is
already 321 lines against the 300-line error gate (`pnpm lint:size:md` output; tracked as T475,
`docs/plans/T475-docs-steering-webui-md-exceeds-the-300-l.md`), and `docs/SKILL.md` + `skill-version`
(currently `1.47.0`, `docs/SKILL.md:5`) with `pnpm --filter=@mt/cli gen:skill`, because a new config key
and env var trip the skill-currency rule.

## Route contract

Every response starts with `available: boolean`; when `false` it is exactly
`{ available: false, mode, reason, hint }` and the HTTP status is **200**.

### `GET /api/history/status`

```json
{
  "available": true, "mode": "git",
  "repoRoot": "/abs/repo", "projectPrefix": "proj", "shallow": false,
  "branch": "main", "detached": false, "head": "f3ffbc441b88ebac92c85b8f6f1b98ebb7aaea06",
  "unborn": false, "upstream": "origin/main", "ahead": 1, "behind": 0,
  "dirty": { "staged": 0, "modified": 1, "untracked": 1, "conflicted": 0, "submodules": 0 },
  "branches": [ { "name": "main", "current": true, "sha": "f3ff…", "upstream": "origin/main" } ]
}
```

`branch` is `null` when `detached`; `ahead`/`behind` are `null` when `upstream` is `null` (E7);
`branches[]` carries the local refs only — `name` short, `sha` full, `upstream` `null` when the branch has
no tracking ref. The earlier `remote: boolean` field is dropped: it conflated "a remote-tracking ref" with
"has an upstream" (correction 4), and `/branches` is where remotes live.

### `GET /api/history/commits?declared=pipelines/pipe01.ts&ref=&before=&limit=30`

```json
{ "available": true, "head": "f3ff…", "unborn": false, "hasMore": true,
  "commits": [ { "sha": "…", "shortSha": "f3ffbc4", "subject": "utf8 name",
                 "author": "Tester", "email": "t@example.com", "date": "2026-11-27T16:30:49+05:00",
                 "parents": ["cdfb7a6…"], "refs": "HEAD -> main" } ] }
```

`declared` omitted ⇒ whole-project history (no `--follow`, pathspec `:(literal).`); `ref` must be a name
from `/branches` (D13); `before` is the last `sha` of the previous page.

### `GET /api/history/diff?declared=pipelines/pipe01.ts&from=<sha>&to=<sha|worktree>`

```json
{ "available": true, "path": "pipelines/pipe01.ts", "from": "e95e5b7…", "to": "worktree",
  "binary": false, "empty": false, "truncated": false, "tooLarge": false,
  "stats": { "added": 2, "removed": 1 },
  "hunks": [ { "header": "@@ -1,3 +1,4 @@",
               "lines": [ { "kind": "ctx", "text": "a", "oldLine": 1, "newLine": 1 },
                          { "kind": "add", "text": "local uncommitted", "newLine": 4 } ] } ] }
```

`kind` ∈ `ctx | add | del`; `from` omitted ⇒ `<to>`'s first parent (empty tree for a root commit);
both omitted ⇒ `HEAD` vs work tree. `from`/`to` must not be equal, else 400.

### `GET /api/history/commit?sha=<sha>`

```json
{ "available": true, "sha": "b4845e9…", "shortSha": "b4845e9",
  "message": "third: edit pipe01 and binary\n", "author": "Tester", "email": "t@example.com",
  "date": "2026-11-27T16:30:49+05:00", "parents": ["e95e5b7…"], "merge": false,
  "files": [ { "path": "pipelines/pipe01.ts", "status": "M", "added": 2, "removed": 1,
               "binary": false, "renameFrom": null } ] }
```

The file list is scoped to the project (D2): a commit that also touched `sibling/other.ts` never shows
it. `merge: true` means `parents.length > 1` and the diff came from `<sha>^1` (D9/D10).

### `GET /api/history/branches`

```json
{ "available": true, "head": "f3ff…",
  "local":  [ { "name": "main", "sha": "f3ff…", "current": true,  "upstream": "origin/main" },
              { "name": "feature/t452-probe", "sha": "b484…", "current": false, "upstream": null } ],
  "remote": [ { "name": "origin/main", "sha": "4ace…", "current": false } ] }
```

Sorted by committerdate (`for-each-ref --sort=-committerdate`), so it matches `git branch --sort` habits.
Kept separate from `/status` because the TUI needs it alone; `/status` embeds the local subset for the
drawer.

### Errors (all routes)

| Status | Body | When |
|---|---|---|
| 200 | `{ available: false, reason, hint }` | git missing, not a repo, bare repo, `off`, `snapshot` mode, timeout |
| 200 | payload + `truncated` / `tooLarge` | diff above the line or byte cap |
| 304 | none | `If-None-Match` hit (D14) |
| 400 | `{ error: "declared is required" }` | missing/blank `declared` (`declared-pipeline.ts:39`) |
| 400 | `{ error: "invalid sha" }` / `"invalid limit"` / `"from equals to"` | parameter fails its regex or range |
| 400 | `{ error: "Path outside project" }` | resolved path escapes the serve root (`resolve-inside-root.ts:19`) |
| 404 | `{ error: "Pipeline not declared: <x>" }` | `mt.json` does not list that path |
| 404 | `{ error: "ref not found: <x>" }` | sha fails `rev-parse --verify`, or `ref` is not in the ref list |
| 500 | `{ error: "<message>" }` | invalid `mt.json`, or git exited unexpectedly on a *read* (never on 128-not-a-repo, which is a 200) |

`hint` is a short human string the drawer prints verbatim in the empty state ("git is not installed",
"this project is not inside a git work tree", "history is switched off (MT_HISTORY=off)").

## Drawer contract (T455 consumes this; T452 ships no UI)

* First open calls `/status` once; the tab picked by `mode` follows T455's rule (`git` → Git tab,
  anything else → Snapshots). No request before the first open (the stub's promise,
  `HistoryDrawer.vue:14-15`).
* The commit list is keyed by the active editor tab's `declared` path; when that tab is not a declared
  pipeline, `declared` is omitted and the repo/project history is shown.
* Selecting a commit fetches `/diff?declared=<active>&to=<sha>`; a `worktree` comparison is offered as
  "vs. current file" only when `dirty.modified > 0` or `dirty.staged > 0`.
* Empty states map 1:1 to contract fields: `available:false`→reason+hint; `unborn:true`→"No commits
  yet"; `empty:true`→"This commit does not touch this file"; `binary:true`; `truncated:true` /
  `tooLarge:true`→banner with the cap; `shallow:true`→"shallow clone — history stops at the graft" (E21).
* `dirty.submodules > 0` gets its own badge and no diff affordance: a gitlink is not a project file, so
  `GET /api/history/diff` is never called with its path (D6, E19). The "vs. current file" action stays
  gated on `dirty.modified`/`dirty.staged` only.
* `before` is only ever the last `sha` of the previous page; when a page returns fewer rows than `limit`,
  the drawer disables "load more" instead of probing `<rootCommit>~1` (D8).
* A 404 is an inline row with retry, never a toast (T455's rule); `available:false` is never an error.
* `data-testid` names T455 will need from this contract: `history-commits`, `history-commit-<sha>`,
  `history-diff`, `history-branches` (the list T455 already commits to,
  `docs/plans/T455-history-drawer-ui.md:68-69`).

## Corrections to the inherited brief

1. `maxBuffer: 1 MiB` → **8 MiB** (D12; measured `ERR_CHILD_PROCESS_STDIO_MAXBUFFER` at 1 MiB, E9).
2. `-- :/<path>` pathspec → **`-- ':(literal)<project-relative>'`** (D3). `:(top,literal)` is banned:
   spelled with a leading slash it silently returns nothing, spelled without one it works but is
   repo-root-relative, so it would force a second path convention (E20); `:/` needs the same
   repo-relative spelling; unquoted paths glob.
3. The scoping clause is now applied to `status` too, and is load-bearing there (D2; unscoped status
   leaked `../sibling/other.ts`, E6).
4. `branches:[{name,current,remote}]` in `/status` becomes `[{name,current,sha,upstream}]` — `remote`
   conflated "a remote-tracking ref" with "has an upstream" (Route contract).
5. No stale-while-revalidate (D14) and no `%(upstream:track,posix)` / `rev-list @{upstream}` calls (D6, D7).
6. `/commit` files need a `status` letter the brief assumed free: it costs the extra `show --raw` call
   (D10).
7. Merge commits and root commits are now specified (they return nothing / need `show`), which the brief
   did not cover (D9, D10; E8).
8. Documentation target moves from `docs/steering/webui.md` (already over the size gate) to
   `docs/steering/webui/history.md` (D16).
9. `dirty` gains a fifth counter, `submodules`: the brief's four would have counted a moved gitlink
   (`1 .M SC.. 160000 …`, E19) as a local edit (D6).
10. The sha regex must reject the **null sha** — `rev-parse --verify --quiet 0{40}` succeeds (E23), so a
    pure regex check would let `?sha=0000…` through to a `200` with an empty body (D13).
11. `%(upstream:track)` stays; the brief's `%x1f` separator idea is replaced by real control bytes because
    `for-each-ref` does not expand the escape (D7, E22).
12. `--untracked-files=all` is pinned (D6, E16); the brief's default would report one entry per dirty
    directory and understate the badge.

## Steps

Implementation is blocked until the approval in "Approval" is recorded.

- [x] Design written: contract, argv, parsers, cache, config precedence, doc targets (this file).
- [ ] `packages/webui/server/utils/git-history.ts` — `runGit` (D4, D12), detection (D5), argv builders
      (D3, D6–D10), cache + ETag (D14), `setGitRunnerForTests()` hook modeled on
      `setAgentRuntimeFactory` (`packages/webui/server/utils/agent-sessions.ts:135`).
- [ ] `packages/webui/server/utils/git-parse.ts` — porcelain v2, `\u001f`/`\u001e` record reader,
      numstat (+`{old => new}`), unified hunk parser (D6, D9, D11).
- [ ] `packages/webui/server/utils/history-mode.ts` — `MT_HISTORY` + `settings.history.mode` (D15).
- [ ] The five routes (D16) + the five `adminRouter.use` lines in `standalone.ts`.
- [ ] `packages/webui/tests/fixtures/git-project.ts` — temp repo builder (branch, rename, binary file,
      UTF-8 name, dirty + untracked + dirty sibling, optional upstream, unborn repo), written under the
      package like `packages/webui/tests/api/pipelines-graph-exports.test.ts:41`, git invoked with
      `-c init.defaultBranch=main -c user.name -c user.email -c commit.gpgsign=false` and
      `GIT_CONFIG_GLOBAL=/dev/null`. Missing `git` **fails the suite with an explicit message** — no
      silent skip.
- [ ] `packages/webui/tests/api/history-git.test.ts` (route level, via `startBackend` as
      `pipelines-graph-exports.test.ts:75` does) + `packages/webui/tests/utils/git-parse.test.ts`
      (parser level). Cases: detection matrix (incl. shallow → `true` after `--depth 1`, E21), sibling
      isolation, `--follow` rename history, binary/`empty`/`truncated`, root commit, merge commit,
      detached HEAD, unborn HEAD, ahead/behind with and without upstream, 400 bad sha, **400 null sha
      (`?sha=0{40}`)**, 404 undeclared, 404 unknown ref, 304 on `If-None-Match`, cache invalidation after
      a `git add`, `MT_HISTORY=off`, timeout via the injected runner, the `dirty.submodules` count for a
      moved gitlink (E19), and the read-only assertion below.
- [ ] Parser guard tests: every emitted pathspec matches `/^:\(literal\)[^*?[]/` (so a `:(top,literal)` or
      a bare glob can never reach git, D3), and the record reader refuses a `%x1f` that arrived literally
      (E22) instead of splitting on it.
- [ ] Read-only gate test: sha256 **and** mtimeMs of `<repoRoot>/.git/index`, plus the full
      `status --porcelain=v2` text, captured before and after calling every route — all identical
      (the measurement behind E12, and E13 proves the fingerprint does change when a write happens).
- [ ] Docs: `docs/steering/webui/history.md` + route-tree line in `webui.md`, `MT_HISTORY` row in
      `docs/steering/tech.md`, `docs/SKILL.md` + `skill-version` bump + `pnpm --filter=@mt/cli
      gen:skill` + `pnpm build:bin`/`pnpm smoke:bin`, `docs/README.md` link if a new steering file is
      added. `docs/steering/layout/studio.md:84,90` keeps saying "stub" until T455 lands.
- [ ] `pnpm lint && pnpm typecheck && pnpm test --filter=@mt/webui`, then `pnpm ci:local` +
      `pnpm test:gpu` before any FF-merge (AGENTS.md gates).

## Done when

* `GET /api/history/commits?declared=pipelines/pipe01-beginning.ts` lists **only** commits touching that
  file, including its pre-rename ones (`--follow`), and never a commit that touched a sibling project.
* A non-git project returns `{ available: false, reason: 'not-a-repo' }` with HTTP 200; the drawer shows
  the snapshot fallback with no toast.
* No route writes to the repository: `.git/index` sha256 + mtime and `git status --porcelain=v2` are
  byte-identical before and after a test that exercises every route.
* Malformed or hostile `sha`/`ref`/`before`/`limit` produce 400/404 JSON, never a git error page, never a
  shell.
* A second identical request within the TTL spawns no git child (asserted through the injected runner's
  call count).

## Evidence log

All measurements are from git 2.50.1 on this host, against throwaway repos under
`/home/boris/.at/compose/ce86a4ae/t452/probe*` (scripts `git-probe*.mjs`), never against this checkout.

| # | Measurement |
|---|---|
| E1 | bundled `rev-parse` → 5 lines in order (`toplevel`, `true`, `proj/`, `/abs/repo/.git`, `false`); `--git-path index` → `../.git/index` |
| E2 | `--follow` + 2 pathspecs → exit 128; unscoped `status` from a subdir leaked `../sibling/other.ts`; `rev-parse --verify --quiet HEAD` on unborn → exit 1; `rev-list @{upstream}...HEAD` without upstream → exit 128 |
| E3 | scoped `log` = 2 commits (post-rename), `--follow` = 3 (pre-rename included) |
| E4 | rename `numstat`: `0	0	proj/pipelines/{pipe01-beginning.ts => pipe01.ts}` unscoped, `2	0	…` when scoped to the new path; `--numstat` vs `--raw` formats are mutually exclusive |
| E5 | `status --porcelain=v2 --branch` clean tree → header lines only |
| E6 | scoped `status` (`.` / `:(literal).` / `:/proj`) → sibling entry gone, paths cwd-relative; `:(top,literal)/<repo-relative>` from a project root in a subdirectory → **silently matched nothing** (both `status` and `log`), hence banned in D3 |
| E7 | `# branch.ab +1 -0` appears once upstream exists; `%(upstream:track,posix)` → `fatal: unrecognized %(upstream) argument`; `<root>~1` verify → exit 1 |
| E8 | merge `show --raw`/`--numstat` → no output, `diff <m>^1 <m>` → `1	0	proj/pipelines.ts`; root commit `show` → `--- /dev/null` + `@@ -0,0 +1,2 @@`; unborn `log` → exit 128 "does not have any commits yet"; `# branch.head (detached)`; `- -	proj/bin.dat` |
| E9 | 60 000-line diff with `maxBuffer: 1 MiB` → `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`; `rev-parse --abbrev-ref HEAD` in a detached tree → `HEAD` |
| E10 | `status` in a non-git dir → exit 128 `fatal: not a git repository`; `show … --end-of-options --numstat` → exit 128 "option must come before non-option arguments" |
| E11 | without `-c core.quotepath=false`: `1	0	"proj/\321\204…ts"`; with it: `1	0	proj/файл.ts`; `:(literal)файл.ts` matches |
| E12 | read-only proof: `.git/index` sha256 **and** mtimeMs identical before/after every probe command with `GIT_OPTIONAL_LOCKS=0`; `status` text unchanged |
| E13 | `-c diff.noprefix=true` → `--- /dev/null` / `+++ "proj/…"` (no `a/`,`b/`); `-c diff.noprefix=false` restores them |
| E14 | `-c diff.external=/bin/false` and `-c diff.textconv=tar` ignored when `--no-ext-diff --no-textconv` are passed; `-c diff.context=99` loses to `-U1`; `-c core.abbrev=8` makes `%h` 8 chars; `-c status.relativePaths=false` turns porcelain-v2 paths repo-relative |
| E15 | `git log --no-pager` → exit 128 `fatal: unrecognized argument: --no-pager`, proving the global must precede the subcommand (D4) |
| E16 | `--untracked-files=normal` collapses a two-file untracked tree into one `? nest/` line; `=all` lists `nest/a.ts` + `nest/sub/deep.ts` (D6) |
| E17 | `for-each-ref --format='%x1f…'` prints the `%x1f`/`%x1e` escapes **verbatim** (exit 0), while `log --format=%x1f…` expands them to real control bytes; literal `\u001f`/`\u001e` in the argv string works for both |
| E18 | `%D` decoration on the main branch → `HEAD -> main, feature/x` (a badge string, never parsed); `diff HEAD -- <file>` output includes the unstaged work-tree edit `+local uncommitted`, which no committed diff contains |
| E19 | submodule case: inside `super/vendor/child`, `--show-superproject-working-tree` → `/abs/super`, `--show-toplevel` → `/abs/super/vendor/child`, `--absolute-git-dir` → `/abs/super/.git/modules/vendor/child` (the index lives there too, so D14's fingerprint keeps working); unscoped `status --porcelain=v2 --untracked-files=all` from `super/proj` after a child commit → `1 .M SC.. 160000 160000 160000 <sha> <sha> ../vendor/child` (XY is `.M`, the `S` column carries the change) while scoped `:(literal).` → empty; `log` inside the child lists only `child c1` |
| E20 | `:(top,literal)proj/pipelines/pipe01.ts` (no slash) → matches from the project root, `:(top,literal)/proj/pipelines/pipe01.ts` (slash) → exit 0 with **empty output**; `--follow` + `:(literal)pipelines/pipe02.ts` → 3 commits (`edit`,`rename`,`c1`), the same list as `--follow` + the plain path, while the same pathspec without `--follow` → 2; `:(literal)pipelines/pipe0?.ts` → empty (glob chars inert) |
| E21 | `--depth 1` clone: `rev-parse --is-shallow-repository` → `true`, `--git-path shallow` → `.git/shallow` (cwd-relative, D13's absolute-path rule applies), `log` → exactly one subject (`c11`); the full clone of the same repo → `false` and 12 subjects |
| E22 | probe16 confirmations, byte-exact: `for-each-ref --format=%(refname)%x1f%(objectname)` → `refs/heads/main%x1f506d…` (escape **not** expanded) while `log --format=%H%x1f%s\u001e` → `<sha>\u001fsuper: add submodule\u001e` (expanded); `%(HEAD)` → `*` for the current ref and a single space otherwise; `--no-pager` after `log` → exit 128, before it → exit 0 |
| E23 | `rev-parse --verify --quiet`: a 9-char unknown prefix → exit 1 + empty stdout; `abc1234^{commit}` → exit 1; **the null sha `0{40}` → exit 0 and is echoed back**, which is why D13 rejects all-zero input before the call |
| not measured | Windows (`git.exe`) path separators and the `:/` form on a UNC root — this repo's supported hosts are Linux/macOS (AGENTS.md has no Windows target); a project root reached through a symlink that escapes the repo (`--show-prefix` reports the logical path, so scoping could silently match nothing → the drawer would show the empty state); a project root that **is** a submodule — E19 measures what git reports (`--show-superproject-working-tree` non-empty inside the child, `../vendor/child` from the parent), not the policy, which stays "treat it as an ordinary repo, never walk the super-project"; case-insensitive filesystems, where two `declared` paths differing only in case collapse into one pathspec; cache hit/miss latency and `timeout` p95 on this repo — D12's budgets are per child process, never measured end-to-end |

## Limits

* Untracked and ignored files have no history — that is T454's job.
* No blame, no staging, no checkout, no stash, no commit, no merge/rebase UI, no CLI command in v1.
* Read-only means read-only: this API never appears in a write path. h3 mounts are verb-agnostic, so each
  handler rejects anything but `GET` itself with `405` — the existing idiom
  (`packages/webui/server/routes/api/live/poll.ts:20-21`,
  `packages/webui/server/routes/api/pipelines/source.ts:29-38`) — and no `POST` route is registered under
  `/api/history/` by T452 at all.
* A project root inside a submodule shows that submodule's own history; the super-project is not walked
  (E19 — `--show-toplevel` and `--absolute-git-dir` both resolve inside the child, so the cache
  fingerprint of D14 keys the child correctly).
* A shallow clone shows history up to the graft only (`shallow: true` in `/status`, set from
  `--is-shallow-repository`, E21).
* Performance target is one git child per uncached request group; a repository with millions of objects
  is out of scope for v1 (the 5 s timeout turns it into `reason: 'timeout'`, not a hung drawer).
* This design file is outside both docs gates: `docs/plans/**` is in markdownlint's `ignores`
  (`.markdownlint-cli2.jsonc:20`) and the md size kind only scans `docs/guiding`, `docs/steering`,
  `samples` and the root files (`scripts/lint-file-size.ts:29-32`). Its length is therefore not a lint
  risk — the *implementation's* doc edits in D16 are, which is why they carry their own gate step.

## Approval

Record this wording (or a refusal) before any implementation commit:

> Approved T452 API change: five read-only `GET /api/history/{status,commits,diff,commit,branches}`
> endpoints, the `MT_HISTORY` env var and the `settings.history.mode` config key, per
> `docs/plans/T452-git-history.md`. No write endpoints; T454's `POST /api/history/snapshots/restore`
> needs its own approval.

Related tasks: T454 (snapshot store + `settings.history` owner), T455 (drawer UI consuming this
contract), T475 (`docs/steering/webui.md` size-gate debt that forces the doc split in D16).
<!-- provenance: row=59918842ba3a -->
