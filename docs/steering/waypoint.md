# @mt/waypoint

← [Architecture](../guiding/architecture.md)

Path: `packages/waypoint/`

**Package ownership (hard rule).** All Source/Target/URI-scheme implementations live only here, in
`packages/waypoint/src`: `defineSource`/`defineTarget`/`defineWaypoint` factories and
`registerSource`/`registerTarget` calls. Samples may alias an existing factory but must not define a reusable
scheme elsewhere. Enforced by `pnpm lint:ownership` (`scripts/package-ownership.test.ts`).

Source and Target implementations for the URI registry. Import as a **side-effect** to register all schemes:

```typescript
import '@mt/waypoint'
```

This registers: `jsonl://`, `md://`, `hs://` / `http://` (source) and `http://` / `https://` (target), `chapter://`, `schema-doc://`, `git://`, `range://`, `void://`, `mem://` (alias of `ephemeral://`), `console://`, `review://`, `events://`, `emit://`.

## Contents

- [URI Scheme Reference](#uri-scheme-reference)
- [Annotations](#annotations)
- [Source/Target Shape](#sourcetarget-shape)
  - [Source resume contract](#source-resume-contract)
- [Atomicity Contract (hard rule)](#atomicity-contract-hard-rule)
- [Key Implementation Details](#key-implementation-details)
  - [`jsonl.ts`](#jsonlts), [`range.ts`](#rangets), [`void.ts`](#voidts), [`console.ts`](#consolets)
  - [`review.ts`](#reviewts), [`http-server.ts`](#http-serverts), [`http-target.ts`](#http-targetts)
  - [`git-worktree.ts`](#git-worktreets), [`schema-doc.ts`](#schema-docts), [`chapter-input.ts`](#chapter-inputts),
    [`chapter-output.ts`](#chapter-outputts)
  - [`book.ts`](#bookts), [`emit.ts`](#emitts), [`md.ts`](#mdts), [`settings.ts`](#settingsts)
- [Listening to run lifecycle](#listening-to-run-lifecycle)
- [`md://` dir mode — write intents](#md-dir-mode--write-intents)
- [Adding a New URI Scheme](#adding-a-new-uri-scheme)
- [Tests](#tests)
- [WP index (scheme catalogue)](#wp-index-scheme-catalogue)
- [Structure Ladder](#structure-ladder)
  - [Batch subflow views: `batch://group|members|return`](#batch-subflow-views-batchgroupmembersreturn)
- [Composing Waypoints: `defineWaypoint`](#composing-waypoints-definewaypoint)

## URI Scheme Reference

| ID | Scheme | File | Source | Target | Notes |
|---|---|---|---|---|---|
| WT001 | `jsonl://./file.jsonl` | `jsonl.ts` | ✓ | ✓ | Supports glob patterns for source |
| WT002 | `md://./chapters/` | `md.ts` | ✓ | ✓ | Markdown files in directory; source `?split=chunks\|paragraphs\|lines` fans each file out with the registered splitter; target `?series=true` splits each document with the registered `series` splitter before writing |
| WT003 | `hs://` / `http://` / `https://` | `http-server.ts` / `http-target.ts` | ✓ | ✓ | Long-lived HTTP POST endpoint (`hs://`/`http://`); outbound HTTP client (`http://`/`https://`) |
| WT004 | `chapter://./en/` | `chapter-output.ts` | — | ✓ | Language-folder chapter layout (`<dir>/<lang>/chapter<N>.md`); sample1 registers this target under its own `@ru` alias; the read side is WT018 |
| WT005 | `schema-doc://./docs/` | `schema-doc.ts` | ✓ | ✓ | Per-chapter schema doc files |
| WT006 | `git://<path>?via=<scheme>&branch=<b>` | `git-worktree.ts` | ✓ | ✓ | Git worktree isolation; `via` (required) names any registered inner scheme; optional auto-commit on close |
| WT007 | `range://<start>..<end>` | `range.ts` | ✓ | — | Integer generator; `?step=` magnitude, direction derived |
| WT008 | `void://` | `void.ts` | — | ✓ | Discards everything (like /dev/null) |
| WT009 | `console://` | `console.ts` | — | ✓ | Terminal sink (stdout/stderr), per-envelope, target-only |
| WT010 | `events://<channel>` | `events.ts` | ✓ | ✓ | Source: live bus subscription — custom channel (`emitEvent()`) or lifecycle type, with `?only=`, `?limit=`, `?timeout=`. Target: run-scoped lifecycle log (`[lifecycle] …` lines) |
| WT011 | `review://./out.md` | `review.ts` | — | ✓ | Glossary pending-proposals review queue as markdown |
| WT012 | — | — | — | — | Retired write-side scheme: a string-form splitter subflow now auto-publishes into the matching `WT015` buffer |
| WT013 | `ephemeral://<namespace>` / `mem://<namespace>` | `ephemeral.ts` | ✓ | ✓ | Process-local in-memory buffer; target clears on open |
| WT014 | `batch://group\|members\|return` | `batch-scope.ts` | ✓ | ✓ | Child-side views of a batch subflow (`.subflow('batch://?size=N', pipe)`) |
| WT015 | `batches://` … `words://` | `entity-buffers.ts` | ✓ | ✓ (`batches` only) | Typed entity-buffer family: `batches`, `chapters`, `paragraphs`, `chunks`, `tokens`, `lines`, `words`; ladder rungs are source-only |
| WT016 | `book://./out/book` | `book.ts` | — | ✓ | Writes the assembled book: `book.md` (markdown) + `book.json` (TOC + warnings); needs the `book` variable from the `book-compiler` tool |
| WT017 | `emit://<channel>` | `emit.ts` | — | ✓ | Publishes each envelope as a custom bus event; `?payload=item\|items\|envelope\|meta`. Consumed by an `events://<channel>` source |
| WT018 | `chapter://./en/` | `chapter-input.ts` | ✓ | — | Chapter-typed source (directory, or a single `.md` file): one envelope per chapter with `meta.chapterNum` stamped, names decide the corpus and the `# Chapter N` heading fallback runs only on a corpus with no numbered names; `?only=1,3` narrows, else `MT_ONLY_CHAPTERS` |

## Annotations

Every scheme factory carries one sealed runtime `waypoint` annotation. The ID is the `ID`
column above; source and target factories share it when they are one waypoint, while a side
registered under its own ID gets its own row (`chapter://` is WT004 as target, WT018 as source).
`meta.schemes` lists the URI schemes the factory serves and `meta.direction` is `source`,
`target` or `both`. One ID may cover different scheme sets per direction — WT003 is the
`hs://`/`http://` source and the `http://`/`https://` target. Each module annotates its factory
right next to the registry call:

```typescript
// packages/waypoint/src/jsonl.ts
annotate(
  createJsonlSource,
  waypoint('WT001', {
    name: 'jsonl source',
    description: 'Streams JSONL envelopes from a file or glob pattern.',
    meta: { schemes: ['jsonl'], direction: 'source' },
  }),
)
registry.registerSource('jsonl', createJsonlSource)

// consumer
annotationsOf(createJsonlSource) // [{ kind: 'waypoint', id: 'WT001', … }]
```

Scan the process-wide registry with `pnpm annotations --kind waypoint`. The
`entity-buffers.ts` family keeps one annotation per export with `meta.schemes` covering
all seven buffers (`WT015`). `WT012` is retired: splitter subflows auto-publish their
children into the `WT015` buffer instead of a separate write-side scheme.

Entity schemes descend the **Structure Ladder** (`jsonl://` → `md://` → `chunks://` ─┬→ `paragraphs://` → `lines://` → `words://` / └→ `tokens://` alternate) — see [Structure Ladder](#structure-ladder) below. Ladder rungs are **source-only** (creational); a string-form splitter subflow auto-publishes its output into the matching rung buffer. `batches://` is a non-ladder package buffer and stays bidirectional.

## Source/Target Shape

Every implementation follows the `Source<T>` / `Target<T>` interfaces from `@mt/core`.

```typescript
// Source: async generator
class JsonlSource implements Source<unknown> {
  uri: string
  lifestyle: 'resumable'
  async *start(ctx: SourceContext): AsyncIterable<ExchangeInput<unknown>> { … }   // stamp a stable `id`; the Runner runs toExchange
  async *resume(ctx: SourceContext, cursor: unknown): AsyncIterable<ExchangeInput<unknown>> { … }   // stamp a stable `id`; the Runner runs toExchange
}

// Target: open/write/close lifecycle
class JsonlTarget implements Target<unknown> {
  uri: string
  async open(ctx: TargetContext): Promise<void> { … }
  async write(ex: Exchange<unknown>, ctx: TargetContext): Promise<void> { … }
  async close(ctx: TargetContext): Promise<void> { … }
}
```

### Source resume contract

`resume(ctx, cursor)` must **skip `cursor` envelopes** of the source's deterministic ordering
(`docs/steering/core.md` — Source cursor). The runner counts envelopes as the target accepts
them and resumes at `sourceStart + envelopesWritten`; replaying already-accepted envelopes makes
the runner double-count and the next resume silently skips unprocessed work. A non-number cursor
means "skip nothing" (`sourceStart = 0`). All waypoint resumable orderings are deterministic
(sorted file walks, buffer insertion order), so a plain skip is exact. Shared helper:
`src/resume.ts` (`resumeFrom(startFn, cursor)` / `skipEnvelopes(stream, n)`), used by `md://`,
`chapter://`, `ephemeral://`, `chapters://`/`paragraphs://`/`chunks://`/`tokens://`/`lines://`/`words://`, `schema-doc://` and `range://`.

## Atomicity Contract (hard rule)

> File writes are atomic (temp-then-rename).

Every waypoint target writes through the helpers in `@mt/core`:

| Helper | Use |
|---|---|
| `atomicWriteFile(path, data)` | Whole-file write: temp sibling → `rename` |
| `AtomicStreamWriter.open(path, runId)` | Streamed write; `commit()` renames on `close()`, `abort()` drops the temp |
| `removeStaleTmpFiles(path)` | Sweep temp files left by an interrupted run |

Target shapes:

- **Per-file targets** (`chapter://`, `schema-doc://`, `md://<dir>`) call `atomicWriteFile`
  per envelope. A crash keeps every chapter written so far intact — never a truncated one.
- **Single-file targets** (`jsonl://<file>`, `md://<file>`) accumulate into
  `<path>.tmp.<runId>` and rename in `close()`. Their `checkpoint()` flushes the staged bytes and
  returns the session envelope count; on resume (`TargetContext.resumeCursor`) they truncate the
  staging file back to the persisted boundary before appending — JSONL by complete-line offset,
  md file mode via an `<tmp>.offsets.json` sidecar of per-envelope byte offsets. Consequences:
  - a crash mid-run leaves the final file untouched (absent, or its previous content);
  - a fresh `open()` sweeps stale `.tmp.` siblings, so a rerun replaces instead of appending
    duplicates — do **not** open these targets with `flags: 'a'` yourself;
  - the final file becomes visible only once `close()` resolves, so read a target
    file only after the run reaches its checkpoint.

`Store.append` (run logs, dead-letter queue) is the one documented exception: those files are
append-only line logs, never re-read whole, so it uses `fs.appendFile` rather than temp+rename.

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

## `md://` dir mode — write intents

A tool never names an output root. It appends an entry to the `mdOutputs` variable (the target also still reads legacy `mdOutputs` variable):

```typescript
{
  name: 'schema-doc',      // logical slot, used in diagnostics
  subdir: 'schema',        // relative to the target root; '' = root itself
  filename: 'chapter1.schema.md',  // basename only
  content: '…',
}
```

The `md://` target resolves the root in `open()` (`absolute URI path` → `waypoint.md.defaultFolder` →
`project.root`) and writes `join(root, subdir, filename)` per intent, atomically. `subdir` must be
relative and free of `..`; `filename` must be a basename. Violations throw — they are tool bugs, not
paths to normalize. `dir` is a deprecated alias for `subdir` (removed next release).

Consequence: retargeting `.to('md://./out')` moves every intent, and tools stay reusable across
layouts. `md://<file>` single-file mode ignores `mdOutputs` entirely.

## Adding a New URI Scheme

1. Create `packages/waypoint/src/<scheme>.ts` implementing `Source<T>` and/or `Target<T>`
2. Call `registry.registerSource('<scheme>', factory)` and/or `registry.registerTarget('<scheme>', factory)` at module level (side-effect)
3. Re-export from `packages/waypoint/src/index.ts`
4. Write tests in `packages/waypoint/tests/builtins/`

### Aliases (programmatic)

Two kinds of alias, both registered from code through builder APIs in `@mt/core`. Aliases are
transparent: no new Source/Target, no engine node — just registry indirection.

#### URI aliases (`@name`)

`@name` in `.from()` / `.to()` is resolved against the project's `mt.json` `uris` table first,
then against code-registered aliases:

```ts
import { defineWaypointAlias } from '@mt/core'

defineWaypointAlias('@en')
  .to('md://./chapters/en')
  .describe('English chapter directory')   // optional
  .register()
```

After that `.from('@en')` behaves exactly like `.from('md://./chapters/en')`. Chains are
supported (`@en` → `@chapters` → real URI) with the same `MAX_URI_ALIAS_DEPTH = 10` cap and
cycle detection as `mt.json` aliases; the full chain appears in the error. Registering the same
name with the same target is a no-op; a different target is a hard definition-time error.
Because the `mt.json` table is consulted first, project config stays the operator's override
surface for any name both sources define.

#### Scheme aliases

A scheme alias is a shorthand scheme that resolves to the canonical scheme's
Source/Target/splitter/buffer-writer factories and shares its key space (`mem://buffer` and
`ephemeral://buffer` address one buffer: process-local, target clears on open). Register one
with:

```ts
import { defineSchemeAlias } from '@mt/core'

defineSchemeAlias('mem')
  .to('ephemeral')
  .describe('Short form of ephemeral://')   // optional
  .register()
```

Alias→alias chains are allowed up to 10 hops; cycles are rejected at registration. A duplicate
pointing at the same canonical scheme is a no-op; a conflicting one (different target, or a name
already used as a canonical scheme) is a hard error.

**Built-in scheme aliases are declared only in `packages/waypoint/src/builtin-aliases.ts`**
(`BUILTIN_SCHEME_ALIASES`), which registers each entry through `defineSchemeAlias()` at module
load — the table is the one place where shorthands are visible and reviewed. `schemeAliases('<canonical>')`
returns the canonical scheme first, then every registered alias, so one
`registerWaypointPair()` call covers all spellings — never repeat an alias inline in another
module. Code-level `@name` URI aliases are declared where the pipeline/project module is defined
with `defineWaypointAlias()`; per-project overrides stay in `mt.json` `uris`.

## Tests

```text
packages/waypoint/tests/builtins/
├── jsonl.test.ts          # JSONL read/write, glob source
├── md.test.ts             # Markdown source/target + dir-mode chapterNum validation
├── chapter-output.test.ts # lang/chapterNum path-validation rejections + happy path
├── chapter-input.test.ts  # chapter-typed source: names win over the heading fallback, ?only=, order, resume tail
├── http-server.test.ts    # HTTP source (real Fastify server)
├── http-target.test.ts    # HTTP target (local node:http server on an ephemeral port)
├── git-worktree.arch.test.ts
├── range.test.ts / range.arch.test.ts   # integer generator: directions, step, validation, resume skip
├── void.test.ts / void.arch.test.ts     # sink no-ops; source-side resolution must throw
├── console.test.ts / console.arch.test.ts # terminal sink formatting, prefix/envelope/stream, target-only registration
├── emit.test.ts / emit.arch.test.ts     # bus publishing, payload modes, end-to-end events:// subscription
├── review.test.ts / review.arch.test.ts # glossary review queue render + atomic write; target-only registration
├── entity-buffers.test.ts # entity buffer schemes: source-only rungs, auto-publish, namespace isolation
└── settings.test.ts
```

Architecture tests (`.arch.test.ts`) verify the registered schemes and interface shapes without full I/O.

## WP index (scheme catalogue)

Canonical IDs are the sealed `waypoint()` annotation IDs (`WT###`). The `WP###` column keeps the older
planned-scheme numbering so existing cross-references still resolve; rows are ordered by WT id. `WT012`
is a retired id, not a scheme.

Categories and use cases mirror the target annotation contract in
[T218](../plans/T218-waypoint-usecase-category-annotations.md). Code currently seals only
`waypoint()`; the `useCase()` and `category()` annotations are still pending (T218, Backlog).

Existing UC rows detected in [uc.md](../guiding/uc.md): `UC013`, `UC021`, `UC022`, `UC023`, `UC024`,
`UC025`, `UC059`. `UC082` ("Use built-in URI waypoint schemes") does not exist yet — it is planned by
T218 (highest existing id is `UC081`) — so those cells are marked *planned*.

| WP    | WT    | Scheme(s) | File | Src | Tgt | Lifestyle | Category | UC | Used in samples |
|-------|-------|-----------|------|-----|-----|-----------|----------|----|-----------------|
| WP001 | WT001 | `jsonl://` | `jsonl.ts` | ✓ | ✓ | resumable | storage | UC021 / UC022 | sample1-tutorial |
| WP002 | WT002 | `md://` | `md.ts` | ✓ | ✓ | resumable | storage | UC082 (planned) | sample1-tutorial, sample2-practical |
| WP003 | WT003 | `hs://` / `http://` / `https://` | `http-server.ts` / `http-target.ts` | ✓ | ✓ (`http`, `https`) | long-lived (source) | transport | UC023 / UC082 (planned) | sample1-tutorial (`pipe02`) |
| WP004 | WT004 | `chapter://` | `chapter-output.ts` | — | ✓ | resumable | storage | UC059 | — (sample1 registers this target under its own `@ru` alias) |
| WP005 | WT005 | `schema-doc://` | `schema-doc.ts` | ✓ | ✓ | resumable | storage | UC082 (planned) | — (schema docs use `md://` write intents) |
| WP006 | WT006 | `git://` (`?via=<inner>`) | `git-worktree.ts` | ✓ | ✓ | resumable | workspace | UC024 / UC025 | — |
| WP008 | WT007 | `range://` | `range.ts` | ✓ | — | resumable | generator | UC082 (planned) | sample1-tutorial (`pipe06`) |
| WP009 | WT008 | `void://` | `void.ts` | — | ✓ | — | sink | UC082 (planned) | sample1-tutorial (`pipe01`/`pipe03`/`pipe04`), sample2-practical |
| WP013 | WT009 | `console://` | `console.ts` | — | ✓ | — | sink | UC082 (planned) | sample1-tutorial (`consolePreviewPipeline`) |
| —     | WT010 | `events://` | `events.ts` | ✓ | ✓ | long-lived (source) | events | UC082 (planned) | sample1-tutorial (`pipe04`: `events://chapterReady`) |
| WP010 | WT011 | `review://` | `review.ts` | — | ✓ | — | storage | UC082 (planned) | — |
| WP012 | WT012 | — (retired) | — | — | — | — | — | — | auto-publish replaces the former write-side scheme |
| WP007 | WT013 | `ephemeral://` / `mem://` | `ephemeral.ts` | ✓ | ✓ | resumable | buffer | UC082 (planned) | — |
| —     | WT014 | `batch://group\|members\|return` | `batch-scope.ts` | ✓ | ✓ (`return` only) | resumable | buffer | UC013 | sample1-tutorial, sample2-practical |
| WP011 | WT015 | `batches://` … `words://` | `entity-buffers.ts` | ✓ | ✓ (`batches` only) | resumable | buffer | UC082 (planned) | sample1-tutorial (`pipe05`: `paragraphs://`, `chunks://`, `tokens://`, `lines://`, `words://`) |
| —     | WT016 | `book://` | `book.ts` | — | ✓ | — | storage | UC082 (planned) | sample2-practical (`assemble`) |
| —     | WT017 | `emit://` | `emit.ts` | — | ✓ | — | events | UC082 (planned) | sample1-tutorial (`pipe04`: `emit://chapterReady`) |
| —     | WT018 | `chapter://` | `chapter-input.ts` | ✓ | — | resumable | storage | UC082 (planned) | — (sample1 registers this source for its own `my-target://` alias) |

`WT015` covers the seven entity-buffer schemes (`batches`, `chapters`, `paragraphs`, `chunks`, `tokens`,
`lines`, `words`). All but `batches` are source-only ladder rungs; `batches` is the non-ladder package
buffer and stays bidirectional. See [Structure Ladder](#structure-ladder).

## Structure Ladder

The **Structure Ladder** is the descent from a whole document to its smallest units. It is a tree: below
`chunks://` it branches into the text descent and the token descent.

```text
jsonl:// → md:// → chunks:// ─┬→ paragraphs:// → lines:// → words://
                              └→ tokens://
```

Each rung is a
URI scheme plus an entity type; descending one rung is a cardinality change, so it happens through a DSL op
(`.flatMap()` fans one envelope out into many, `.subflow('batch://?size=N', pipe)` groups many into one).

| Level | Scheme          | Entity type | Typical op             |
|-------|-----------------|-------------|------------------------|
| 0     | `jsonl://`      | record      | `.from()`              |
| 1     | `md://`         | document / chapter | `.flatMap()` (split into chapters) |
| 2     | `chunks://`     | chunk       | `.subflow('#chunks')` (registered splitter; token-bounded chunks) |
| 3     | `paragraphs://` | paragraph   | `.flatMap()` (split a chunk into paragraphs; carry `chunkId`) |
| 4     | `lines://`      | line        | `.flatMap()` (split into lines) |
| 5     | `words://`      | word        | `.subflow('batch://?size=N', pipe)` (group words) |
| alt   | `tokens://`     | token       | `.flatMap()` (chunk → BPE tokens; sibling of `paragraphs://`, parent `chunks://`) |

**Chunks are the coarsest rung under the document.** A document is first split into token-bounded,
`---`-separated chunks (the fixated text units sent to the LLM for translation); each chunk is then
descended into paragraphs, lines and words. A chunk is the largest unit that still fits one request; it
does not group paragraphs, paragraphs are derived from it (and carry its `chunkId`). The `chunkSplit` tool
(`@mt/tools`) fixates a chapter into `---`-separated chunks; `chunkClean` strips the separators again.

Descent with the registered splitter — one chapter in, its chunks out:

```typescript
import { definePipeline } from '@mt/core'
import '@mt/tools'                          // registers chunks/paragraphs/lines/words/series splitters

export default definePipeline()
  .from('md://./chapters/')                 // level 1 — one envelope per chapter (string body)
  .subflow('#chunks', 'chapters')           // level 2 — chapter markdown → Chunk[] (MT_CHUNK_SIZE)
                                            //           and auto-publish into chunks://chapters
```

The `chunks` splitter is the shipped form of the manual `readChapterDoc` + `splitIntoChunks` +
`heuristicTokenCount` glue; the token budget follows `meta.chunkSize` → tool option → mt.json
`settings.chunkSize` → `MT_CHUNK_SIZE` → `DEFAULT_CHUNK_TARGET`.

**Alternate route: `chunks → tokens`.** Instead of descending into paragraphs, a chunk can be tokenized into
tiktoken-style BPE tokens (`Token`: `chunkId`, `tokenId`, decoded `text`) — what the LLM actually sees. The
`tokenizeChunk()` helper (`@mt/tools` `normalization/token-splitter.ts`, `gpt-tokenizer`; ~4 chars/token fallback
flagged `heuristic`) does the split. Demonstrated by `tokenLadderPipeline` in `sample1-tutorial/pipelines/pipe05-chunks-ladder.ts`.

Rung 0 (`jsonl://`) is the entry point for machine-readable input; rungs 2–5 and `tokens://` are process-local buffers, so
a ladder that crosses a process boundary must re-enter through a file waypoint (`jsonl://`, `md://`). These rungs are
source-only. A string-form splitter subflow `.subflow('#<rung>', '<namespace>')` publishes its children into
`<rung>://<namespace>`; the next stage reads `.from('<rung>://<namespace>')`. The namespace defaults to `default`, so
`.subflow('#chunks')` fills `chunks://` == `chunks://default`. Use `batches://` when a package must survive the hop
between pipelines as one envelope (it is not a ladder rung).

### Batch subflow views: `batch://group|members|return`

Child-side views of a batch subflow (`.subflow('batch://?size=N', pipe)`, see [core.md](core.md#batch-subflow-subflowbatch-pipe)); no namespace, no global buffer — they read/write `RunContext.batchScope`. `batch://group` and `batch://return` are rejected in the subflow source position; `batch://members` is also accepted there as shorthand for a member child (a source-less child gets `.from('batch://members')` injected).

| URI | Kind | Meaning |
|---|---|---|
| `batch://group` | source | The package as ONE exchange (`item` = `items[]`, members carried for batch-aware tools) |
| `batch://members` | source | Each member as its own exchange (own id/meta/variables, `meta.batchIndex`, group edits stamped on); also a `.subflow('batch://members', pipe)` shorthand for a source-less child |
| `batch://return` | target | Hand a result back: group exchange -> its changed variables reach all members; member exchange -> replaces that member by id |

Outside a batch scope they throw. No `resume()`: scope state is in-memory, a resumed run replays the scope.

## Composing Waypoints: `defineWaypoint`

`defineWaypoint(source|target, hooks)` wraps an existing Source/Target **instance** with lifecycle hooks
— no new scheme registration needed:

- Source hooks: `onStart`, `filter` (drop envelopes), `onItem`
- Target hooks: `onOpen`, `onWrite`, `onClose`

Demonstrated in `samples/sample1-tutorial/pipelines/pipe07-normalize-analyze.ts` (`waypointLogPipeline`), which re-runs the normalize chain
with an audit-logging `jsonl://` source and `md://` target. The base accepts a URI string or an instance
(`defineSource(...)` / `defineTarget(...)`); the sample passes instances so the wrapped endpoints are built
explicitly next to their hooks.
