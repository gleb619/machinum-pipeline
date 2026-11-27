# T452 — design(webui): git-backed project history — read-only API + drawer

## Keywords

Keywords: webui, history, git, studio, api, packages/webui/server/routes/api, packages/components/src/components/HistoryDrawer.vue

## Goal

Show the served project's git history inside the studio **History** drawer: branch, working-tree status,
recent commits, per-file diff, branch list. Read-only — no checkout, commit, stage or ref mutation.
When the project is not inside a git work tree (or `MT_HISTORY=off`), the endpoint reports
`{ available: false, reason }` and the drawer falls back to the T454 snapshot tab.

Plan only. Implementation is gated by the API-change rule (new endpoints) and needs user approval.

## Time

Planned: 3h
Estimated: 3h

## Spec

### Detection

- `execFile('git', ['-C', root, 'rev-parse', '--show-toplevel'])`; `--is-inside-work-tree` must be `true`.
- If the repo root is an ancestor of the project root, every pathspec is scoped with
  `-- :/<path-relative-to-repo-root>` so a sibling project never leaks. If the project root is
  *not* inside the repo root → unavailable.
- `git` missing (`ENOENT`), not a repo (exit 128) or timeout → `{ available: false, reason }`
  with HTTP 200 so the UI can render a fallback, not an error toast.

### API (all `GET`, all under `/api/history/`)

| Route | Response |
|---|---|
| `/api/history/status` | `{ available, mode:'git', repoRoot, branch, detached, ahead, behind, dirty:{staged,modified,untracked}, branches:[{name,current,remote}] }` |
| `/api/history/commits?declared=…&limit=30&before=<sha>` | `{ commits:[{sha,shortSha,author,email,date,subject,parents}], hasMore }` |
| `/api/history/diff?declared=…&from=<sha>&to=<sha\|worktree>` | `{ path, stats:{added,removed}, hunks:[{header,lines:[{kind,text,oldLine?,newLine?}]}], truncated }` |
| `/api/history/commit?sha=…` | `{ sha, message, author, date, files:[{path,status,added,removed}] }` |
| `/api/history/branches` | `{ local:[…], remote:[…], head }` (merged in `/status` for the drawer; kept separate for TUI) |

`declared` is resolved by the existing `resolveDeclaredPipeline()` whitelist (`mt.json → pipelines`), so
the client never supplies a filesystem path. `limit` is clamped to 1…100.

### Security

- `execFile`, never a shell; fixed argv templates per route; no user string becomes a flag.
- Refs: sha must match `/^[0-9a-f]{7,40}$/`; branch names are validated against the `for-each-ref` result
  set (never passed to `git` unchecked).
- `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `-c core.quotepath=false`, `--no-pager`.
- Per-call `timeout: 5000`, `maxBuffer: 1 MiB`; diff lines capped at 2 000, then `truncated: true`.
- Binary file (`-diff` attribute or a NUL byte in the first 8 KiB) → `{ binary: true }`, no hunks.
- Renames: `--follow` for a single path; no rename UI in v1.

### Caching

- In-memory LRU keyed `projectRoot + HEAD sha + index mtime + declared`; TTL 30 s for commits/diff,
  2 s for status (working tree changes without a commit).
- Responses carry a fingerprint `ETag` like the graph route; `If-None-Match` → `304`.
- Invalidate on `HEAD`/index mtime change; a background revalidation must never block the drawer.

### UI (T455 consumes this)

- Drawer tabs: **Git**: status header (branch, ahead/behind, dirty badge), commit list (date, author,
  short sha), diff of the active tab's file for the selected commit, branch list.
- Empty states: not a repo, no commits yet (unborn HEAD), file untouched by the commit, shallow clone note.
- Diff renderer: unified hunks, `+`/`-`/space gutters, monospace; syntax highlighting is out of scope.

### Sharing

Endpoints are plain HTTP with no studio-only fields, so the TUI can render the same data and the VS Code
webview reuses the `@mt/components` drawer unchanged. No CLI command in v1.

## Steps

- [ ] `packages/webui/server/utils/git-history.ts`: detection, argv builders, ref validation, timeout, cache.
- [ ] Routes `packages/webui/server/routes/api/history/{status,commits,diff,commit,branches}.ts`.
- [ ] `webui/tests/api/history-git.test.ts` on a temp repo fixture: detection, path scoping, log filter,
      diff hunk parse, 400 on a bad sha, 404 on a non-declared path, unavailable fallback, timeout.
- [ ] Document `MT_HISTORY` (on/off) and the read-only guarantee in `docs/steering/webui.md`.
- [ ] Get user approval for the new public endpoints (API-change gate) before implementation.

## Done when

- `GET /api/history/commits?declared=pipelines/pipe01-beginning.ts` lists only commits touching that file.
- A non-git project returns `{ available: false }` and the drawer shows the snapshot fallback with no toast.
- No route writes to the repository; `git status` is unchanged after exercising every endpoint.

## Limits

- Untracked/ignored files have no history (that is what T454 snapshots are for).
- No blame, no staging, no checkout, no stash, no merge/rebase UI.
- Repos where the project root is a submodule show the submodule's own history only.
<!-- provenance: row=59918842ba3a -->
