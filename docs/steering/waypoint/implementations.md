# Waypoint — key implementation details

> Part of [the waypoint steering doc](../waypoint.md).

## Key Implementation Details

### `jsonl.ts`

- Source: streams lines from `.jsonl` file, supports glob patterns and a position cursor for resume
- Each line must be a JSON object with an `item` property or an `item` variable (`{ id?, item, meta?, variables? }`; the `jsonl://` target writes the persisted form `{ id, items?, variables }` where the payload is only the `item` variable); a missing `meta`
  defaults to `{}`, `variables` to `[]`, and a missing `id` to the stable `<file>#<line-index>`. Malformed JSON or a missing/invalid `item`/`meta` throws with a `file:line`
  location (1-based physical line number)
- Cursor: single file → envelope index among non-blank lines (blank lines are skipped and never
  counted); glob → `{ fileIndex, line }` where `line` is the envelope index in the file at
  `fileIndex` (legacy numeric cursors map to the first file). Non-numeric/non-glob cursors throw
  `invalid jsonl cursor`
- `batchSize` is honored on both `start()` and `resume()` — resumed runs see the same cardinality
- One shared line reader (`readLines()`/`readFiles()`) backs start, resume and glob paths, so
  numbering is identical everywhere
- Target: `AtomicStreamWriter` on `open()`, JSON lines on `write()`, `commit()` (rename) on `close()`.
  `checkpoint()` fsyncs the staging file and returns the session envelope count; on resume the
  staged file is truncated to `resumeCursor` complete lines first (falling back to the published
  file when the staging file is gone).
- `isGlobPattern()` / `isGlobCursor()` helpers for glob vs direct path detection

### `range.ts`

- Source-only integer generator: `range://<start>..<end>` yields `{ item: n, meta: {} }` per number
  from `start` to `end` inclusive (`uri.path || uri.host` carries the range; the parser puts `1..10`
  in the host for `range://1..10`)
- Direction derived from start/end comparison (`5..3` yields 5,4,3); `?step=` is a positive-integer
  **magnitude** applied in that direction. `0..0` / `3..3` yield exactly one envelope
- Validation throws naming the bad component (`start`, `end`, `step`): missing `..`, non-integer,
  non-positive step
- `lifestyle: 'resumable'`; `resume()` via `resumeFrom()` — the numeric ordering is deterministic
  by construction. No `batchSize`: use the engine's `.subflow('batch://?size=N', pipe)` for cardinality changes

### `void.ts`

- Target-only sink: `void://` discards every envelope (open/close are no-ops)
- `checkpoint()` counts the envelopes handed over, so a resume does not replay work whose only
  effect was discarding it. Nothing is stored, so the count itself is not crash-durable

### `console.ts`

- Target-only terminal sink: `console://[?format=auto|json|pretty][&prefix=<text>][&envelope=true|1][&stream=stdout|stderr]`;
  registered as a built-in in `packages/waypoint/src/console.ts` (`createConsoleTarget`,
  `renderConsoleExchange`) with no source registration (`resolveSource` throws)
- Writes each envelope to stdout (default) or stderr immediately with one trailing newline; no
  buffering, no atomicity contract
- `prefix=<text>` is prepended to every output line (multi-line items: every line)
- `envelope=true|1` prints the full exchange `{ id, item, items?, meta, variables }` instead of just `item`
- Unknown `format` or `stream` values throw at factory time
- `checkpoint()` counts accepted envelopes: `write()` resolves once the sink takes the chunk (and
  waits for `drain` under backpressure). Stdout/stderr are not durable storage — a crash can still
  lose buffered terminal output
- Used in `sample1-tutorial` by `consolePreviewPipeline` (`mt run ./pipelines/pipe01-beginning.ts --pipeline consolePreviewPipeline`), which prints each input
  line prefixed with `[preview]` plus a space

| Query option | Values | Default | Behavior |
|---|---|---|---|
| `format` | `auto`, `json`, `pretty` | `auto` | `auto`: strings as-is, everything else compact JSON; `json`: compact JSON always (strings quoted); `pretty`: 2-space indented JSON |
| `prefix` | text | — | Prepended to every output line |
| `envelope` | `true`, `1` | `false` | Print the full exchange instead of just `item` |
| `stream` | `stdout`, `stderr` | `stdout` | Destination stream |

### `review.ts`

- Target-only glossary review queue (T140): `review://./glossary.review.md` renders the pending
  proposals (`term.pending`) of the glossary envelope as a markdown worksheet, plus a locked-terms
  section; the last glossary envelope wins and every write publishes atomically (temp + rename)
- The glossary is read from the `glossary` variable (legacy `glossary` variable accepted), or parsed from a JSON-string / object `item`
  (structural `ReviewGlossary` mirror of `@mt/tools` `Glossary` — waypoint must not import
  `@mt/tools`, keep the mirror in sync); envelopes without a glossary throw a clear error
- `checkpoint()` counts the rendered worksheets written so far

### `http-server.ts`

- `Lifecycle: 'long-lived'` — persists across pauses/resumes
- Listener comes from `@mt/core`'s refcounted registry (`acquireListener`), so several `hs://`
  sources and a running `mt serve` share one `http.Server` per `host:port`; the server closes only
  when the last lease releases. No `resume()` support
- Default bind stays `127.0.0.1`; an explicit URI host is honoured (`localhost` maps to
  `127.0.0.1`). A foreign process on the port still fails with an `EADDRINUSE` error naming
  `host:port`
- Endpoints: `POST <uri.path>` ingest, `GET /health`, `GET /events` (SSE). When the listener is
  shared, health/events move under the ingest prefix (`<uri.path>/health`, `<uri.path>/events`) so
  they cannot shadow admin `/api/*`; ingest paths under `/api/*` are rejected when the source opens
- Pause withdraws the ingest route; resume re-adds it. Done/failed and shutdown remove every route
  and release the lease
- `/events` is a read-only fan-out: each envelope handed to the pipeline is mirrored to every
  subscriber. It never reads or clears the ingest buffer, so subscribing cannot steal items
- Query options: `port`, `count` (stop after N yielded), `maxBodyBytes` (default 1 MiB, oversize →
  `413`), `maxBuffer` (default 1000 undelivered envelopes, full → `503` + `Retry-After`)
- Shutdown ends all subscriber responses before releasing the lease — an open SSE connection must
  not block run teardown
- **Child mode** — when `MT_INGEST_PARENT` is set (spawned processor under `mt serve`), the source
  binds an ephemeral loopback port and registers `{path, runId, targetUrl}` via
  `POST /api/ingest/register`; the parent forwards `POST <path>` bodies to it. It deregisters on
  teardown with `DELETE /api/ingest/register`

### `http-target.ts`

- Target-only HTTP client: `http://` and `https://` are registered as targets, `hs://` stays
  source-only — the role is positional, `.from('http://…')` still listens, `.to('http://…')` sends
- One request per exchange. The response body is discarded (terminal target): 2xx means "accepted"
- Body: `contentType=json` (default) sends the exchange `{ id, item | items, meta, variables }`;
  `item` sends the payload alone; `text` sends it as plain text
- `X-MT-Exchange-Id` carries the exchange id on every request (idempotency key)
- `bearer=<NAME>` names an environment variable (project env over `process.env`) or a vault entry
  holding the token; the value is sent as `Authorization: Bearer …`. A reference that looks like a
  token (contains `.` or is longer than 64 chars) is rejected — a secret never travels in the URI
- Retries: network errors, 429 and 5xx, with exponential backoff honouring `Retry-After`; every
  other non-2xx status (and every 3xx) fails the item at once. Redirects are not followed
  (`redirect: 'manual'`) — a redirect to another origin is a failure, not a hop
- `checkpoint()` counts the 2xx-acked exchanges, so a crash resume replays the unacked ones
  (at-least-once delivery)
- Control parameters (`method`, `bearer`, `timeoutMs`, `retries`, `batch`, `contentType`,
  `header.*`) are consumed by the target and never forwarded to the server
- Log lines carry the masked URL (`maskUrl`): credential-looking query values are replaced by `***`

| Query option | Values | Default | Behavior |
|---|---|---|---|
| `method` | `POST`, `PUT`, `PATCH`, `DELETE` | `POST` | HTTP verb; `GET`/`HEAD` are rejected at parse time |
| `bearer` | env-var / vault-entry name | — | `Authorization: Bearer …`; never an inline token |
| `timeoutMs` | positive integer | `30000` | Per-request timeout (`AbortSignal.timeout`) |
| `retries` | integer >= 0 | `3` | Retries for network errors, 429 and 5xx |
| `batch` | `true`, `1` | `false` | `true`: one request per batch exchange, body carries `items[]` |
| `contentType` | `json`, `item`, `text` | `json` | Body shape |
| `header.<Name>` | header value | — | Extra static header |

## Listening to run lifecycle

`SourceContext`/`TargetContext` carry an optional `events?: RunEvents` — a Runner-built facade
exposing only `subscribe(listener): () => void`. Event types: `started`, `step-done` (with
`stepId`), `paused`, `resumed`, `done`, `failed` (with `error`). The Runner writes each event to
`events.jsonl` first and only then notifies listeners (fire-and-forget; listener errors are
logged, never thrown). Pattern: subscribe in `start()`/`open()`, **unsubscribe in `close()` or a
generator's `finally`** — a source must not hold a listener after the run released it.
`http-server.ts` is the reference example: it mirrors `paused`/`resumed`/`done`/`failed` into its
`/events` SSE stream as `{"type":"lifecycle","event":<RunEventType>}` frames, next to the
per-envelope fan-out, and unsubscribes in the generator's `finally`.

The `events://` scheme (`packages/waypoint/src/events.ts`) is asymmetric on purpose:

- **Source** — a live subscription to the process-wide event bus (`@mt/core`, `emitEvent()` /
  `subscribeEvent()`). The channel name is the URI host (`events://chapReceived` → `chapReceived`).
  A name that is a lifecycle type (`started`, `step-done`, `paused`, `resumed`, `done`, `failed`)
  subscribes to that lifecycle event; `?only=a,b` filters lifecycle types and leaves the name a
  pure label; any other name is a **custom channel**. Delivery is live (events arrive as they are
  published) with the channel history replayed first, so a late subscriber still sees what came
  before. End conditions: a **custom** subscription ends when the channel closes (every publishing
  run ended); a **lifecycle** subscription has no producer to wait for — its own run can never
  publish `done` before it ends — so it ends with the last *other* live run of the process. Both
  also end when `?limit=N` / `?timeout=<ms>` trigger. The yielded envelope is
  `{ id, item: BusEvent, meta: { eventName, eventTs, eventRunId } }`. The source is
  `lifestyle: 'long-lived'` — a live stream has no cursor to resume from.
- **Target** — unchanged and **run-scoped**: it subscribes to `ctx.events` (the current run) and
  logs `[lifecycle] <type>` lines. A target belongs to one run, so it never watches the bus.

The `#` shortcut (e.g. `#only=done`, bare `#`) resolves through the alias layer to
`events://default?<qualifier>`. To publish custom events from a pipeline without a `.tap()`,
use the `emit://<channel>` target (WT017): it is the write-side counterpart of this source.

### `git-worktree.ts`

- Sole syntax: `git://./out?via=<inner>&branch=<b>&commit=on-close` — `via` is required and names
  any registered inner scheme (`jsonl`, `md`, `chapter`, …); no other form is accepted
- `GitWorktreeSource` / `GitWorktreeTarget` — use `createWorktree()` / `removeWorktree()` from `@mt/core/engine/git-worktree`
- Target calls `autoCommit()` in `close()` when `commit` query param is set
- On close with `commit=on-close`, `mergeWorktreeToMain()` rebases the worktree branch onto the
  base branch **inside the worktree** (base history never rewritten), then fast-forwards the base
  branch in `repoRoot` only if it is the checked-out branch with a clean tracked tree — the
  operator's checkout is never switched. Base branch auto-detection: `origin/HEAD` →
  `init.defaultBranch` → repoRoot's current branch; overridable via `?base=<name>`. A skipped
  merge leaves the mt branch unmerged and surfaces a run warning (`logger.warn`) naming it (T170)

### Runner auto-commit (`commit=on-close`)

- On Target close the Runner calls `autoCommit(projectRoot, undefined, [outputPath])` — it
  stages **only the target's output path** (git pathspec commit), never `git add -A`, so
  unrelated WIP edits and untracked files (e.g. `.env`) stay out of the commit (T169)
- Output path derives from the target URI via `resolveWaypointPath` semantics
  (`uri.path || uri.host`, `waypoint.<scheme>.defaultFolder` for bare filenames); directory
  targets match recursively
- Both implement `lifestyle: 'resumable'`

### `schema-doc.ts`

- Parses/serialises custom schema-doc format (YAML + CSV sections)
- `parseSchemaDoc()` / `extractTextContent()` helpers

### `chapter-input.ts`

- Source only: `chapter://<dir|file.md>` emits one envelope per chapter with `meta.chapterNum`
  stamped, so a book directory can be read without re-filtering it downstream (`md://` is type-blind)
- Recognition is corpus-level, names win: pass 1 numbers the `*.md` files from their names only —
  the normalized name the target writes (`chapter7.md`), else the authored name
  (`chapter-1.en.md` → number + inline lang). If pass 1 found any chapter that is the corpus and the
  heading fallback never runs (no body is read). Only a corpus with no numbered names at all falls
  back to the body heading `# Chapter N` / `# Глава N` (`chapterHeadingNumber` in `@mt/core`); a
  file matching neither is not a chapter and never reaches the stream (`index.md`, `plot.md`). The
  per-file order would let derived artefacts in — `schema/chapter1.summary.md` repeats the parent
  chapter's heading verbatim and would enter as a second chapter 1
- The root may be a single `.md` file (`stat`, `ENOENT` ignored): the same recognition on that one
  file, zero or one envelope, so `chapter://<file.md>` works where `md://<file.md>` did
- `meta.lang` comes from the inline name code, else from the deepest subdirectory; envelopes are
  ordered `lang` → `chapterNum` → path, which is also the resume cursor's order (`resumeFrom`). That
  is chapter-number order, not `md://`'s path order, so swapping a `md://` entry point for this one
  reorders the stream and invalidates existing run cursors
- `?only=1,3` narrows at factory time and wins over `MT_ONLY_CHAPTERS`; a non-numeric entry throws,
  a number that is not a positive integer is dropped (an `?only=` left with nothing valid falls
  through to the environment). A missing root (directory or file) yields nothing
- `id` is `chapter:<absolute file path>`; the read contract is shared with the `chapterNumberOf` /
  `onlyChapters` helpers in `@mt/tools`, which delegate to the same core functions

### `chapter-output.ts`

- Writes `<base-dir>/<lang>/chapter<num>.md` per envelope (lang optional → `<base-dir>/chapter<num>.md`)
- Path-safety (mirrors the `md://` intent rules): `meta.lang` must match `/^[\p{L}\p{N}_-]+$/u`
  (single segment — no separators, no `..`); `meta.chapterNum` (or legacy `chapter`) must be a
  non-negative integer; the auto-increment fallback is always safe. Violations throw an error
  naming the key, never silently rewrite. The final path is additionally asserted inside
  `baseDir` via `relative()` (no `..` prefix) as defence in depth

### `book.ts`

- Target only: `book://<dir>` resolves `<dir>` against `project.root` (bare name -> `project.root/<name>`)
- Writes `book.md` (the markdown item) and `book.json` (`{ title, toc, warnings }`) with `atomicWriteFile`
- The `book` variable (published by the `book-compiler` tool) carries the TOC and the warnings; a
  missing variable or a non-string item throws before anything is written, so a rejected envelope
  leaves no partial book behind

### `emit.ts`

- Target-only bus publisher: `emit://<channel>[?payload=item|items|envelope|meta]` publishes
  one custom event per envelope with `emitEvent(channel, payload)`; default payload is
  `env.item`, `envelope` sends `{ id, item, items?, meta, variables }`
- The counterpart is the `events://<channel>` **source**; both ends must share a process
  (one `defineProcess([...]).parallel(true)` or one `mt run`). `emitEvent()` marks the run as
  the channel's emitter, so the channel closes when the run ends and a subscriber's live
  stream finishes on its own
- `emit://` with no channel, an unknown `payload`, or a lifecycle name (`started`, `step-done`,
  `paused`, `resumed`, `done`, `failed`) throws at factory time — lifecycle names belong to the
  Runner
- `checkpoint()` counts published envelopes. The bus is process-local and not durable: a crash
  replay may publish the same event again (at-least-once)
- Demonstrated by `sample1-tutorial` (`pipe04`): the publisher writes `.to('emit://chapterReady')`
  and the subscriber reads `.from('events://chapterReady')`

### `md.ts`

- Source query `?split=chunks|paragraphs|lines` reads each markdown file, resolves the
  registered splitter (`#chunks`, `#paragraphs`, `#lines`) and emits one envelope per split
  entity instead of one envelope per file. Without the parameter the source is unchanged.
  An unknown value throws at factory time listing the allowed values; a missing splitter throws
  a clear error when the source starts (`@mt/tools` registers `chunks`/`paragraphs`/`lines`).
  Resume cursors count emitted split envelopes, so `resume(ctx, n)` skips exactly `n` of them.
- Target query `?series=true` (or `?series=1`) is syntax sugar for `.subflow('#series')` +
  `.to('md://...')`: each incoming markdown item is passed through `registry.resolveSplitter('series')`
  (with `{ run }` as context) and every part is written through the normal file/dir path. File
  mode appends each part; dir mode without `mdOutputs` writes `chapterN.md` per part. Combining it
  with `mdOutputs` intents throws, because there is no unambiguous filename for a part. Import
  `@mt/tools` to register the `series` splitter; a missing splitter throws a clear error.
- Dir mode chapter numbering is validated before any write, because `meta` arrives uncast from
  sources/LLMs/flatMaps (`chapter-files.ts` owns the rules, `assertChapterNum` / `assertChapterKey`):
  - **Numbered chapters need no emitter.** `chapterIndexer` stamps `meta.chapterNum`; the dir
    target writes `chapter<N>.md` itself. The canonical form is
    `.use(chapterIndexer).to('@en')` with `"en": "md://./chapters/en"` in `mt.json` `uris`
    (or `.to('md://./chapters/en')` directly). `mdOutputEmitter` is only for *additional*
    files (summaries, indexes, sidecars) that share the same target root;
  - `meta.chapterNum` is the chapter number and must be a non-negative integer: `-1`, `1.5`,
    `'abc'` and `'a/../../x'` throw an error naming `meta.chapterNum` instead of becoming
    `chapter-1.md` / `chapter1.5.md` / `chapterabc.md` / an escaped path. `0` is honoured (the
    fallback tests `undefined`, never `||` — the old `||` swallowed `0` into `chapter1.md`);
  - the legacy `meta.chapter` key is a **routing key**, not only a number: a number follows the
    `meta.chapterNum` rule, a string must be one safe path segment (`^[\p{L}\p{N}_-]+$`, so
    `chapter1-counts.md` keeps working while `a/b` or `../../pwned` throw). Absent both keys, the
    implicit auto-increment is used and is always safe;
  - the resolved path is asserted inside the target root via `relative()` (no `..` prefix, not
    absolute) as defence in depth, before `mkdirSync` / `atomicWriteFile`;
  - two envelopes may not target the same chapter file: the second write throws (naming the path and
    the envelope that wrote it) instead of silently overwriting the first chapter. The guard is
    per-session; `?series=true` parts are exempt because they always take the next auto index.
  `md://<file>` single-file mode has no chapter numbering and is unaffected.

### `settings.ts`

- `getWaypointSetting(key)` — reads from `mt.json` waypoint section
- `resolveWaypointPath(uri, scheme, settings, projectRoot)` — the single resolver for all
  waypoint paths: absolute URI paths are returned unchanged, every relative path (including glob
  patterns) anchors at `projectRoot` (`ctx.run.global.project.root`), never `process.cwd()`;
  `waypoint.<scheme>.defaultFolder` is prepended only for bare filenames (no directory separator)
- `resolveWaypointRoot(uri, scheme, settings, projectRoot)` — thin wrapper over
  `resolveWaypointPath` (the bare-filename rule is a no-op for directory-style URIs); used where
  a waypoint composes paths under a root (`md://` dir mode)
