# T454 — design(webui): .history snapshot store fallback for non-git projects

## Keywords

Keywords: webui, history, snapshots, storage, gc, packages/webui/server/utils, packages/core/src/sync

## Goal

Give a non-git project (or a git project with `MT_HISTORY=snapshot`) a local, content-addressed file
history for changes that travel through mt: editor saves, `mt sync` writes and TUI writes.
List / diff / restore over HTTP, same drawer shape as T452.

Plan only. Implementation touches a write path (restore) and new endpoints → API-change gate.

## Time

Planned: 4h
Estimated: 4h

## Spec

### Config (`mt.json`, project-local)

```json
{ "settings": { "history": {
  "mode": "auto",            // auto | git | snapshot | off
  "dir": ".history",         // relative to the project root, gitignored
  "maxBytes": 2097152,       // per snapshot; larger files are skipped, not truncated
  "keepPerFile": 50,
  "maxAgeDays": 30,
  "maxTotalBytes": 209715200
} } }
```

`auto` = git when a repo is detected (T452), otherwise snapshots. `off` disables both tabs.
The directory is runtime state: it must be gitignored (root `.gitignore` already ignores `.history`
and `.mt/`) and never synced to a remote.

### Layout (content-addressed, atomic)

```text
<project>/.history/
  objects/<aa>/<sha256>          # raw bytes, one file per distinct content, write-once
  events.jsonl                   # append-only; one event per line (< 4 KiB)
  tmp/                           # same-filesystem temp for temp-then-rename
```

Event line:
`{"id":"<sha256>","ts":"<ISO-8601>","path":"pipelines/pipe01-beginning.ts","bytes":1234,"source":"editor-save|sync-write|sync-delete|restore","runId?":"…"}`

- Write: `tmp/<rand>` → `rename` into `objects/aa/<sha>` (skip when it already exists), then one
  `O_APPEND` line to `events.jsonl`. Crash after the rename but before the append leaves an
  unreferenced object — GC removes it, no index corruption.
- `sync-delete` events carry the last known sha; restore of a delete recreates the file.
- Dedupe: identical content = identical object; events still record every write, so ordering is kept.
- Single-process writer is not assumed: appends are atomic under 4 KiB on POSIX; reads tolerate a
  partially written trailing line (drop it).

### Capture points (honest scope)

Hook `writeSyncFile` / `deleteSyncFile` in `@mt/core` (used by the editor API, `mt sync` and the TUI),
passing `source` and an optional `runId`. Excluded: `.mt/`, `.history/`, `.git/`, `node_modules/`,
declared ignore globs, files above `maxBytes`, secrets/config (`mt.json`, `mt.local.json`, vault files).
**Not captured:** writes by an external editor (native VS Code, vim), tool/target output outside the
sync helper, and anything before this feature exists. State that in the drawer empty state.

### Retention / GC

- Keep the last `keepPerFile` events per path and drop events older than `maxAgeDays`.
- Never delete an object referenced by a surviving event.
- Hard cap `maxTotalBytes`: evict oldest events first, then orphan objects.
- Runs on startup (debounced), after every 100 events, and via `mt history gc` (future CLI).
- `mt history` must never run while a run is active against the same project: a lock file with a PID
  and a 10 s stale timeout.

### API (read + one guarded write)

| Route | Response |
|---|---|
| `GET /api/history/snapshots?declared=…&limit=50&before=<ts\|id>` | `{ available, events:[{id,ts,path,bytes,source}], hasMore }` |
| `GET /api/history/snapshots/diff?declared=…&id=<sha>&against=<sha\|head>` | `{ path, hunks:[…], stats, truncated }` (same shape as T452) |
| `GET /api/history/snapshots/content?id=<sha>` | raw text (cap 1 MiB) or `{ binary:true }` |
| `POST /api/history/snapshots/restore` | `{ id, path, expectedHead:<sha> }` → writes through `writeSyncFile`, records a `restore` event; `409` on a head mismatch, `400` on a path outside the declared whitelist |

`declared` reuses `resolveDeclaredPipeline()`; snapshot ids must match `/^[0-9a-f]{64}$/`; restore is
restricted to declared pipeline paths, never `mt.json`, vault files or `.mt/`.

### UI (T455)

- Snapshots tab: event list grouped by date with path + size + source, diff against the previous
  snapshot or the current file, a restore button behind a confirm dialog.
- Empty state names the limits above (external edits are not captured).

## Steps

- [ ] `packages/core/src/sync/history-store.ts`: object write, event append, list, read, GC, lock.
- [ ] Wire `resolveHistoryConfig()` from `mt.json settings.history`; default `auto`.
- [ ] Capture hooks in `writeSyncFile` / `deleteSyncFile` with `source`/`runId`; ignore list.
- [ ] Routes `packages/webui/server/routes/api/history/snapshots/{index,diff,content,restore}.ts`.
- [ ] Tests: dedupe, concurrent appends, truncated trailing line, GC references, binary skip,
      ignored paths, restore conflict, path outside whitelist.
- [ ] User approval for the restore write endpoint before implementation.

## Done when

- Saving a pipeline in the studio appends exactly one event and one object; resaving identical bytes
  adds an event but no object.
- `GET /api/history/snapshots?declared=…` lists events newest-first; diff renders against `head`.
- GC keeps every object referenced by a surviving event; store size stays under `maxTotalBytes`.
- Killing the process mid-write leaves a readable store (partial trailing line ignored).

## Limits

- Per-machine and per-checkout; never synced or shared.
- External editor writes and tool/target side effects are invisible (documented in the drawer).
- Deleting `.history/` loses the history with no recovery.
<!-- provenance: row=0399d547945f -->
