# T454 — design(webui): .history snapshot store fallback for non-git projects

## Keywords

Keywords: webui, history, snapshots, storage, gc, packages/webui/server/utils, packages/core/src/sync

## Goal

Give a non-git project (or a git project with `MT_HISTORY=snapshot`) a local, content-addressed file
history for changes that travel through mt: studio editor saves and sync writes. List / diff / restore
over HTTP, same drawer shape as T452.

**Design only.** The restore endpoint is a new write path and every route is new public API → the
API-change gate applies; implementation waits for explicit user approval (see *Approval gate*).

## Time

Planned: 4h
Estimated: 4h

## Verified starting point

Checked against the tree on 2026-11-27 (feat/t454):

| Fact | Where | Consequence for this design |
|---|---|---|
| `writeSyncFile` / `deleteSyncFile` exist, root + relative POSIX path, atomic temp→rename, symlink walk | `packages/core/src/sync/apply.ts:137,155` | the store hook goes here, not in a new writer |
| Studio editor save is `atomicWriteFile(pipeline.path, text)` — **not** `writeSyncFile` | `packages/webui/server/routes/api/pipelines/source.ts:54` | the route must be moved onto `writeSyncFile` or it records nothing |
| Real `writeSyncFile` callers are the sync mirror paths | `webui/server/routes/api/sync/files.ts:164`, `cli/src/utils/remote-client/sync.ts:166`, `cli/src/utils/worker-client.ts:214` | `mt sync` is covered by the core hook; the served root is the *mirror*, not the project |
| The TUI writes no files (HTTP-only) | `packages/tui/src` — no `writeFile`/`atomicWriteFile` | **no TUI hook**; TUI edits already arrive through the webui routes |
| `.history` is gitignored but **not** excluded from mt's own sync scope | `.gitignore:23` vs `scope.ts:16,166` | `mt sync --scope project` would push `.history/objects` to a remote → must be added to the hard excludes |
| `settings` is an untyped bag | `packages/core/src/types/settings.ts:6` | `settings.history` needs its own validation; a bad value must never break `mt run` |
| `resolveDeclaredPipeline()` requires the file to exist (`assertExists`) | `webui/server/utils/declared-pipeline.ts:68` | history must list/diff/restore a file that was deleted → a non-existence-tolerant variant is needed |
| Routes are registered twice: Nitro file routing + `createBackendApp()` | `webui/server/standalone.ts:22-53,193-215` | every new route needs an import + `adminRouter.use(...)`, and `routes.arch.test.ts` asserts the files |
| `routes.arch.test.ts` / `layers.arch.test.ts` pin route files and import direction | `packages/webui/tests/` | new files are cheap; importing anything but `@mt/core` from a route is not |

## Spec

### Config and mode resolution

`mt.json` (project-local; `mt.local.json` may override through the existing `imports`):

```json
{ "settings": { "history": {
  "mode": "auto",            // auto | git | snapshot | off
  "dir": ".history",         // relative to the project root, gitignored
  "maxBytes": 2097152,       // per snapshot; larger files are skipped, never truncated
  "keepPerFile": 50,
  "maxAgeDays": 30,
  "maxTotalBytes": 209715200
} } }
```

- `resolveHistoryConfig(projectRoot)` lives next to the store and returns a fully-defaulted object.
  Validation degrades, never throws: an unknown `mode`, a non-number or an out-of-range value is
  replaced by the default and logged once per root via `formatLogLine('warn', ...)`. Rationale:
  this is a UI/history preference; a typo must not stop `mt run`.
- Clamps: `maxBytes` 64 KiB…64 MiB, `keepPerFile` 1…1000, `maxAgeDays` 1…3650,
  `maxTotalBytes` ≥ `maxBytes`, upper bound 10 GiB.
- `dir` is normalised with `normalizeSyncPath()`; anything absolute, containing `..`, or outside the
  root falls back to `.history`.
- Precedence: `MT_HISTORY` env (`off|0|false` → off, `git`, `snapshot`, `auto`) > `settings.history.mode`
  > `auto`. `auto` = git when a work tree is detected (T452 detection helper), otherwise snapshot.
- `off` disables both history tabs; the store stops capturing and the endpoint answers
  `{ available: false, reason: 'history is off' }` with HTTP 200.

### Layout (content-addressed, append-only)

```text
<root>/.history/
  objects/<aa>/<sha256>   # raw bytes, one file per distinct content, write-once, mode 0644
  events.jsonl            # append-only; one event per line, hard cap 4 KiB
  retention.json          # GC output: { dropped: string[], updatedAt } — tiny, atomically replaced
  store.lock              # JSON { pid, ts } — held only by GC/compaction
  tmp/                    # same-filesystem temp for the object temp→rename
```

Event line (always < 4 KiB; a longer path is skipped with one WARN):

```json
{"v":1,"id":"<sha256>","ts":"2026-11-27T10:00:00.000Z","path":"pipelines/pipe01-beginning.ts","bytes":1234,"source":"editor-save"}
```

- `source` ∈ `editor-save | sync-write | sync-delete | restore`.
- A delete has no object of its own: it repeats the **last known sha** for that path as `id` and
  records `"deleted":true`. Restoring it recreates the file from that object.
- Write order: `tmp/<rand>` → `rename` to `objects/<aa>/<sha>` (skipped when the object exists), then
  one `appendFile('events.jsonl')`. A crash between the two leaves an unreferenced object; GC removes
  it and no reader can be corrupted.
- The object name is the SHA-256 of the bytes, so dedupe is free: identical content is one object,
  every write is still one event, so ordering and provenance are preserved.

### Store API (`packages/core/src/sync/history-store.ts`, exported from `@mt/core`)

```ts
interface HistoryEvent { id, ts, path, bytes, source, deleted?, runId? }
interface HistoryStore {
  record(path: string, data: Buffer, opts: { source, runId? }): Promise<HistoryEvent | null>
  recordDelete(path: string, opts: { source, runId? }): Promise<HistoryEvent | null>
  list(opts: { path?: string; limit: number; before?: { ts: string } }): Promise<HistoryEvent[]>
  head(path: string): Promise<HistoryEvent | undefined>
  read(id: string, opts?: { maxBytes?: number }): Promise<Buffer | undefined>
  previous(path: string, id: string): Promise<HistoryEvent | undefined>
  gc(opts?: { now?: Date }): Promise<{ droppedEvents: number; droppedObjects: number; bytes: number }>
  stats(): Promise<{ events: number; objects: number; bytes: number; oldest?: string; newest?: string }>
}
```

- Instances are memoised per real root in a module-level `Map`, invalidated when `mt.json`'s mtime
  changes, so a route does not re-read config per request and two callers in one process share the
  same lazy index.
- `record()` returns `null` (and does nothing) for: protected paths, the history dir itself,
  paths matching `remote.sync.exclude`, files over `maxBytes`, and binary
  content (a NUL in the first 8 KiB). Binary and oversized skips are logged at DEBUG with the path,
  once per path per process.
- Reads tolerate a partially written trailing line: if the file does not end with `\n` and the last
  line does not parse as JSON, it is dropped. Any other unparsable line is skipped with one WARN —
  never a thrown error, so one bad byte cannot hide the whole history.
- **No `prev` field and no in-memory index is trusted across processes.** `previous()` and `head()`
  scan newest→oldest; the scan is bounded by the retention cap (`keepPerFile` × distinct paths), which
  keeps the worst case at a few thousand lines. An on-disk index would need invalidation across the
  mirror-client / serve process pair and is deliberately out of scope for v1.

### Capture points (corrected)

1. **Core write helpers.** Add `history?: { source: HistorySource; runId?: string } | false` to
   `SyncApplyOptions` (`packages/core/src/types/sync/apply.ts`); the store root is the `root` argument
   the helper already takes.
   `writeSyncFile` records after a successful `atomicWriteFile`; `deleteSyncFile` records only when it
   actually removed a file. Capture failures are logged and swallowed — a history outage must never
   fail a user's save or a sync.
2. **Editor save route.** `PUT /api/pipelines/source` switches from `atomicWriteFile(pipeline.path, …)`
   to `writeSyncFile(pipeline.projectRoot, relativePath, text, { history: { source: 'editor-save' } })`.
   Behaviour note: a declared pipeline that is a symlink is now rejected with 400 instead of being
   written through — stricter, and consistent with sync.
3. **`mt sync` / worker pull.** `remote-client/sync.ts` and `worker-client.ts` pass
   `{ source: 'sync-write' | 'sync-delete' }`. The store root is the **write target** (the mirror), so
   each mirror keeps its own `.history`; the snapshots API only exposes the served root in v1.
4. **Restore.** The restore route writes through `writeSyncFile` with `source: 'restore'`.

Excluded from capture in every path: `.mt/`, `.history/`, `.git/`, `node_modules/`, `dist/`,
`.env*`, vault/KeePass/embed files, `mt.json` and `mt.local.json`, plus every glob in
`remote.sync.exclude`.

**Not captured, and stated in the drawer empty state:** writes by an external editor (native VS Code,
vim), tool/target output that does not go through the sync helpers, and anything written before the
feature existed.

### Hard exclusions (prerequisite)

`.history` and `.history/**` must be added to `DEFAULT_SYNC_EXCLUDE`
(`packages/core/src/sync/scope.ts:16`) and to `isProtectedSyncPath()` (`scope.ts:166`), next to `.mt`
and `.git`. Without that, `walkSyncFiles` and `collectSyncScope` would offer `.history/objects` to
`mt sync` and to `/api/sync/files`, pushing every historical blob to a remote. The same check makes
restore refuse a `.history` target for free.

### Concurrency, lock and crash safety

- Appends are single `appendFile()` calls of < 4 KiB lines; POSIX makes concurrent `O_APPEND` writes of
  that size atomic, so two processes never interleave inside a line. No lock is taken on the hot path.
- `store.lock` is created with `O_EXCL` by GC only. Stale detection: the lock is stale when its `ts` is
  older than 10 s **or** `process.kill(pid, 0)` throws `ESRCH`. A stale lock is removed and retried once;
  a live lock makes GC return `{ skipped: 'locked' }` and the caller retries later — it never blocks a
  request.
- Writers `stat` the lock file (≤ 200 ms, one `stat`) before appending; if a GC lock exists they wait up
  to 250 ms, then record anyway. Rationale: losing one event is strictly better than blocking a save,
  and the object is already durable.
- Compaction (the only read-modify-write): create lock → rename `events.jsonl` to
  `events.<ts>.gc` → create a fresh `events.jsonl` with `O_EXCL` → read the `.gc` file → append the
  survivors in their original order → append the new event ids to `retention.json` → unlink `.gc` →
  remove the lock. A writer that opens the path after the rename writes into the new file; a writer
  that had opened the old inode lands in `.gc` and is read back as a survivor. The remaining window is
  one in-flight append during the rename — bounded, non-corrupting, accepted in *Limits*.

### Retention / GC

- Survivors: the newest `keepPerFile` events per `path`, all within `maxAgeDays`, minus the drop set
  already recorded in `retention.json`.
- `maxTotalBytes` is enforced by evicting the oldest surviving events first, then deleting objects no
  surviving event references.
- Objects are deleted only when no surviving event (including recorded drops' referents excluded) names
  their sha; a delete event's `id` counts as a reference for the preceding write, so a delete never
  strands the last copy.
- Triggers: once on store creation (debounced 5 s), when the live event counter reaches 100, and from a
  future `mt history gc` command. GC never runs inside a request that already holds the lock.
- Observations go through `formatLogLine`, one line per GC run: level `info`, compact JSON meta
  (`{ events, objects, bytes, droppedEvents, droppedObjects }`).

### API

All routes inherit the serve bearer token and the `x-mt-project` selection through `serveRootOf()`.
`declared` is resolved by the existing whitelist, so the client never supplies a filesystem path.

| Route | Response |
|---|---|
| `GET /api/history/status` | T452 owns the shape; T454 adds a `snapshots` key: `{ available, mode, snapshots: { dir, events, objects, bytes, oldest, newest } }`. `mode` becomes `'git' \| 'snapshot' \| 'off'` — T455 keys its default tab on it |
| `GET /api/history/snapshots?declared=…&limit=50&before=<ISO ts>` | `{ available, events:[{id,ts,path,bytes,source,deleted}], hasMore }`, newest first |
| `GET /api/history/snapshots/diff?declared=…&id=<sha>&against=<sha\|prev\|head>` | `{ path, stats:{added,removed}, hunks:[{header,lines:[{kind,text,oldLine?,newLine?}]}], truncated }` — byte-identical shape to T452 |
| `GET /api/history/snapshots/content?id=<sha>` | raw text, `Content-Type: text/plain; charset=utf-8`; `{ binary: true }` (JSON) when the object has a NUL in the first 8 KiB |
| `POST /api/history/snapshots/restore` | `{ id, path, expectedHead:<sha> }` → `{ ok, path, id, head }` |

- `id` must match `/^[0-9a-f]{64}$/` before any filesystem access; anything else is `400`.
- `against=head` reads the current file on disk; `against=prev` is the newest event for that path older
  than `id`; `against=<sha>` is another snapshot. A deleted `head` renders as an all-removed diff.
- Diff caps: 1 MiB per side, 2 000 lines, then `truncated: true`. Content cap 1 MiB.
- `declared` is tolerant of a missing file for `snapshots`, `diff` and `restore` (a file that was
  deleted still has history), but never of a path outside `mt.json -> pipelines`.

| Status | Body | When |
|---|---|---|
| 200 | `{ available: false, reason }` | `mode: off`, or no `.history` yet, or a non-git project with an empty store |
| 400 | `{ error }` | missing/invalid `declared`, bad or unsafe `id`, path outside the whitelist |
| 404 | `{ error }` | declared path not listed in `mt.json`, or unknown snapshot id |
| 409 | `{ error, head }` | `expectedHead` does not equal the current head for `path` |
| 413 | `{ error }` | the object exceeds the restore cap (`maxBytes`) |
| 500 | `{ error }` | malformed `mt.json` or an I/O failure |

### Whitelist change

`resolveDeclaredPipeline()` (`webui/server/utils/declared-pipeline.ts:39`) calls `assertExists()` and
throws 404 when the file is gone. History needs the opposite. Add
`resolveDeclaredPath(event, { requireExists?: boolean })` in the same module, factor the loop into it,
and let `resolveDeclaredPipeline` = `resolveDeclaredPath(event, { requireExists: true })`. The route
error table stays identical; the only new behaviour is that a declared-but-missing path resolves.
This is a small public-surface addition and part of the approval ask.

### Restore (the only write)

1. `resolveDeclaredPath(event, { requireExists: false })` → `projectRoot`, relative `path`.
2. Reject `isProtectedSyncPath(path)`, anything outside the declared list, and `path === 'mt.json'`.
3. `head = store.head(path)?.id`. `expectedHead` missing or different → `409` with the actual head.
4. `read(id)` → missing object → `404`; `size > maxBytes` → `413`.
5. `writeSyncFile(projectRoot, path, bytes, { maxBytes, history: { root, source: 'restore', runId } })`.
6. Respond `{ ok: true, path, id, head: <new event id> }`.

Restoring a `deleted` event recreates the file from the recorded sha; restoring an older write replaces
the current content. The response's `head` is what the UI must send as `expectedHead` next time.

### UI contract (T455, not implemented here)

- Snapshots tab: events grouped by date with path, size and source; diff against `prev` or `head`;
  restore behind a confirm dialog that shows the target path and the head it is replacing.
- Empty state names the limits: external editor writes are not captured, `.history` is per machine, and
  deleting the directory loses the history with no recovery.

### Security

- No shell, no user string in a path: ids are hex-only, `declared` goes through the existing resolver,
  paths through `normalizeSyncPath` + the whitelist.
- The store never follows symlinks (`writeSyncFile`'s walk) and never writes outside `projectRoot`.
- History config and the event log are never synced: `.history` joins the hard excludes; `mt.json`
  itself is excluded from capture.
- No new auth surface: restore is a normal `/api/*` route behind the serve token. The restore body is
  small; the existing 64 MB request cap is not reused and a 16 KiB body cap is applied instead.

## Steps

- [ ] `packages/core/src/sync/history-store.ts` + `packages/core/src/types/sync/history.ts`
      (`HistoryConfig`, `HistoryEvent`, `HistorySource`, `HistoryStore`); export from `packages/core/src/index.ts`.
- [ ] `resolveHistoryConfig()` + `MT_HISTORY` precedence; degrade-with-WARN validation.
- [ ] `.history`/`.history/**` in `DEFAULT_SYNC_EXCLUDE` and `isProtectedSyncPath()`; extend
      `packages/core/tests/sync.test.ts` for the new exclusion.
- [ ] `history?: { source, runId? }` in `SyncApplyOptions`; record/delete hooks in `apply.ts`.
- [ ] Move `PUT /api/pipelines/source` onto `writeSyncFile` with `source: 'editor-save'`.
- [ ] `resolveDeclaredPath(event, { requireExists })` in `webui/server/utils/declared-pipeline.ts`.
- [ ] Shared text-diff util `webui/server/utils/text-diff.ts` producing T452's hunk shape (T452 reuses it).
- [ ] Routes `webui/server/routes/api/history/status.ts` (T452 owns it — add the `snapshots` key only)
      and `history/snapshots/{index,diff,content,restore}.ts`; register all of them in
      `createBackendApp()` (`webui/server/standalone.ts`) and add them to `routes.arch.test.ts`.
- [ ] Tests (below).
- [ ] Document `settings.history`, `MT_HISTORY` and the capture limits in `docs/steering/webui.md`
      (+ the route tree in that file).
- [ ] Get explicit user approval for the approval gate below before writing any code.

## Tests

`packages/core/tests/history-store.test.ts` (temp dir fixture):

- identical bytes twice → one object, two events; different bytes → two objects.
- a concurrent `Promise.all` of 50 records → 50 parsable lines, no interleaving.
- a hand-written partial trailing line is ignored; a corrupt middle line is skipped with a WARN.
- delete then restore → the file is recreated with the recorded bytes; `head`/`previous` ordering.
- GC: `keepPerFile` keeps the newest N per path; `maxAgeDays` drops the old; every object referenced by
  a survivor exists afterwards; `maxTotalBytes` evicts oldest-first and the store stays under the cap.
- GC against an unreferenced crash-orphan object removes it and no event.
- binary (NUL) and oversized files record nothing; `.history`, `.mt`, `mt.json`, `.env` are refused.
- stale lock (dead pid) is taken over; a live lock makes GC return `skipped`.

`packages/webui/tests/api/history-snapshots.test.ts` (`startBackend` fixture, remember to unset
`MT_SERVE_TOKEN`):

- list newest-first, `hasMore`, `before` paging.
- diff against `prev` and against `head`; deleted head renders all-removed; binary → `{ binary: true }`.
- restore happy path (file content changes, one `restore` event); `409` on a stale `expectedHead`;
  `400` for a non-declared path and for `mt.json`; `404` for an unknown id.
- `declared` for a deleted file still lists its history (the tolerant resolver).
- `mode: off` → `{ available: false }` with HTTP 200.

## Done when

- Saving a pipeline in the studio appends exactly one event and one object; resaving identical bytes
  adds an event but no object.
- `GET /api/history/snapshots?declared=…` lists events newest-first; diff renders against `head`.
- GC keeps every object referenced by a surviving event; the store stays under `maxTotalBytes`.
- Killing the process mid-write leaves a readable store (partial trailing line ignored).
- `mt sync --scope project` never offers `.history/` to a peer.

## Limits

- Best effort, not a journal: one in-flight event can be lost when GC compacts concurrently; no
  corruption, no index damage.
- Per-machine and per-checkout; never synced or shared. Mirror history is not exposed by the API in v1.
- External editor writes and tool/target side effects are invisible (documented in the drawer).
- Deleting `.history/` loses the history with no recovery.
- No `mt history` CLI in v1; `mt history gc` is a follow-up and will need its own skill-doc bump.

## Approval gate (API-change rule)

Before implementation the user must approve, explicitly:

1. the four new routes plus the additive `snapshots` key on `GET /api/history/status`;
2. the restore write endpoint (first non-run write path in the admin API);
3. `resolveDeclaredPath(..., { requireExists: false })` as a new exported util;
4. `.history` in the sync hard excludes and `history` in `SyncApplyOptions`;
5. the `PUT /api/pipelines/source` move onto `writeSyncFile` (symlinked declared paths become 400).
<!-- provenance: row=0399d547945f -->
