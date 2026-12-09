# Core — Runner, events, metrics, checkpoints

> Part of [the core steering doc](../core.md).

## Engine

### `engine/runner.ts` — `Runner`

Main execution loop. Methods: `start()`, `pause()`, `resume()`, `unpause()`. Manages state machine, checkpoint writes, event log, dead-letter.

The constructor takes optional `RunnerOptions`: `pipelineFile` (the source file relative to the
project root) and `pipelineName` (its named export) are recorded in `state.json`, so
`mt resume <runId>` can reload the right pipeline without the operator remembering it. `runId`
replays an explicit engine run id (used by `mt worker` children). `resume()` rejects with a clear
`pipelineId mismatch` error when the loaded pipeline's `id` differs from the run's.

One recursive builder, `buildStream(pipeline, input, runContext) → AsyncIterable<Exchange>`, drives
every level of nesting.

`input` is the stream entering the step chain (`null` at the top level). Each step either
replaces or extends that stream: `source` starts a new one, `tool`/`batch`/`flatmap`/
`split`/`tap`/`filter`/`fork`/`subflow` map it, `target` consumes it into a sink. `filter` is the
engine-internal keep/drop pass (`filterStream()`) — it shrinks the stream, never fans out, and carries
`{ filter, kept, dropped }` stats on its `step-done` event ([filters.md](../filters.md)). `fork` and `subflow` call
`buildStream` again with the child pipeline, so nested pipelines support **every** DSL op, not
just tools. Nested runs extend the checkpoint path (`<stepId>/fork-<n>`, `<stepId>/subflow`) and
inherit the run context (same `runId`, logger scoped to the node).

**Run event log** — every run appends one JSON line per event to `.mt/runs/<runId>/events.jsonl`
through `Store.append` (append-only, never temp+rename); the backend tails this file for SSE
(UC015/UC029), so it must exist for every normal run.

| `RunEventType` | Emitted when | extra field |
|---|---|---|
| `started` | `start()` persisted the initial state | — |
| `step-done` | a step's stream ran dry, a `target` finished writing, or a nested fork/subflow node completed | `stepId` |
| `paused` | `pause()` persisted | — |
| `resumed` | `unpause()` / `resume()` took the run back to `running` | — |
| `done` | the run reached its terminal `done` state | — |
| `failed` | `failRun()` persisted the failure | `error` |

Events are written *after* the matching `state.json` write, so a tailer never sees an event
running ahead of the persisted state. A stream-shaped step only reports `step-done` when its
consumer pulls the last envelope, so upstream steps are recorded before the sink. A `pause`
that lands in the tail window (stream drained, terminal transition not yet made) is unraveled by
`markRunDone()` instead of stranding the run in `paused` — `paused → done` is not a legal edge.

**In-process events (`RunEvents`)** — alongside the file log, the Runner exposes a subscription
facade: `runner.subscribeEvents(listener)` returns an unsubscribe function, and
`RunnerOptions.events` seeds initial listeners. The facade (`{ subscribe }` only, never the
Runner) is also passed to sources/targets as `ctx.events`. Ordering guarantee: the events.jsonl
line is appended *first*, listeners are published *after* (fire-and-forget, never awaited, so
listener latency cannot stall the state machine). Listener errors (throws and rejections) are
logged via the run logger at warn level (`run event listener failed`, meta `eventType`/`stepId`)
and never thrown — a bad listener can never fail a run.

**Default target** — a root pipeline that has a source but no target gets a `void://` target
appended by the **Runner** (not by the DSL, whose private `withVoidTarget()` helper is for nested
children only): `registry.resolveTarget('void://')` when the scheme is registered (`@mt/waypoint`),
otherwise the built-in discard target in `src/void-target.ts` — core cannot depend on
`@mt/waypoint`. The discard target counts accepted envelopes; `checkpoint()` returns that count.
Only the root pipeline is patched — nested fork/subflow/batch children keep their own contract.

**Per-step log files** — the runner mirrors its step-scoped log lines to
`.mt/runs/<runId>/logs/<stepId>.log`. Those writes are best-effort: a failed write (ENOSPC,
EACCES, a run dir removed mid-run) is swallowed, never surfaces as an unhandled rejection and never
affects the run.

**Log line format (`src/logging.ts`)** — every human-readable runtime log line (console,
`run.log`, `logs/<stepId>.log`) is built by `formatLogLine()`:

```text
<ISO-8601 UTC timestamp with ms> [<LEVEL>] <message>[ <compact-json-meta>]
2026-11-03T11:23:29.471Z [INFO] md target 'md://./chapters' wrote 1 file(s)
```

`escapeLogNewlines()` folds CR/LF into the literal `\n` and TAB into `\t`, so one log call is
always one physical line. `createConsoleLogger({ format })` and `formatJsonLogLine()` provide the
JSONL alternative: `{"ts","level","message","meta"?}`, with raw newlines kept inside the JSON
string. `setLogFormat('json')` switches the process-wide `log` singleton, which `mt run --json`
and `mt resume --json` call before importing a pipeline module.

The Runner carries the format in `RunnerOptions.logFormat` and uses it for the console and
`logs/<stepId>.log` lines, so a `ctx.run.logger` call from a tool, source or target stays JSONL in
both sinks. `DuplexLogger` applies the same format to the CLI's `run.log`; it does not receive
engine lines. Text remains the default, including for library callers that build a `Runner`
without `logFormat`. Do not hand-build `[timestamp] [LEVEL]` strings.

### `event-bus.ts` — process-wide publish/subscribe

One bus per process, independent of the run lifecycle: pipelines publish and subscribe to named
channels without knowing about each other.

```typescript
import { emitEvent, subscribeEvent } from '@mt/core'

emitEvent('chapterReady', { chapter: 3, title: 'The Quiet Harbour' })
const unsubscribe = subscribeEvent('chapterReady', (event) => log.info('got', event))
```

- `BusEvent` — `{ type, ts, runId?, stepId?, error?, payload? }`.
- `emitEvent(type, payload?)` — validates a non-empty `type` (throws `TypeError` otherwise) and
  returns the published event. Inside a run it carries the run id and **registers that run as an
  emitter** of the channel.
- `subscribeEvent(type, listener, onClose?)` — returns an unsubscribe function. A late subscriber
  first receives the channel **history** (the last 100 events), then live events. Listener throws
  and rejections are caught and logged (`event bus listener failed`) — they never reach the
  publisher.
- **Close rule (custom channels)** — a channel that had at least one emitter closes when *every*
  emitter run has ended. The Runner calls `closeBusRun(runId)` when a run reaches `done`/`failed`;
  closing notifies the subscribers through `onClose`. Publishing again reopens the channel.
- **Lifecycle events** (`started`, `step-done`, `paused`, `resumed`, `done`, `failed`) are published
  to the bus as well, but they never register the publishing run as an emitter — otherwise a
  subscriber run would keep its own channel open forever.
- **Live runs** — the Runner registers its run (`openBusRun(runId)`) synchronously, before the first
  `await` of `start()`/`resume()`, and unregisters it when the run ends (`closeBusRun(runId)`).
  `subscribeBusRuns(runId, onChange)` tells a watcher whether *another* run of the process is still
  live. The synchronous registration is what lets `defineProcess([...]).parallel(true)` start every
  sibling run before any of them attaches a subscription.
- The channel name is the raw `type` string — the `events://` waypoint maps a URI onto it.

**Run context (`AsyncLocalStorage`)** — `withRunContext(runId, fn)` (the same pattern as
`wrap.ts`) scopes the run id, and the Runner wraps the whole `executeSteps()` in it, so
`emitEvent()` inside a `.tap()` carries the current run id.
`packages/core/tests/event-bus.test.ts` proves that the context propagates through the runner's
async-generator chain.

### `metrics.ts` / `metrics-store.ts` — run metrics (SQLite, WAL)

Per-run timing metrics for step invocations, persisted to SQLite (`better-sqlite3` under Node,
`bun:sqlite` under Bun — same dynamic-require driver trick as the webui backend, so the single-file binary works and a broken native addon is non-fatal). The one deliberate exception to the "core has zero external runtime dependencies" rule; the driver loads lazily at open time.

- **Event shape** (`MetricsEvent`, exporter-facing — Prometheus/OTel consumers read this, not SQL):
  `{ runId, pipelineId, stepType: 'tool'|'stage'|'usage'|'run', stepName (engine step id), toolName,
  exchangeId, startedAt (ISO), durationMs, outcome: 'ok'|'error', errorMessage?, stagePath?,
  tokens?, score?, llmCalls?, llmCacheHits? }`. Runner `'tool'`, `wrap()` `'stage'`,
  `recordStageLlmUsage()` `'usage'` (never in `okCount`).
- **Where it hooks in**: the Runner creates a recorder in `start()`/`resume()` and closes it on
  `done`/`failed`. Each tool invoke inside `withRetry` is timed (params + interceptors + invoke +
  retries); cached invocations return before timing, so only real work is measured. Works with zero
  user-registered interceptors.
- **Recorder** (`BufferedMetricsRecorder` via `createMetricsRecorder`): events buffer in memory and
  flush in batches — the driver is sync, so a flush yields once through `setImmediate` to collapse
  bursts, runs on a 1s unref'd timer, at a 500-event high-water mark, and always on `close()`.
  Flush/close failures are warn-logged and dropped; metrics never fail or block a run. It rolls
  `llmCalls`/`llmCacheHits` up per stage (`usageByStage()`) into `metrics_runs.stage_usage`; the Runner logs one line.
- **Store** (`SqliteMetricsStore.open(dbPath)`): `PRAGMA journal_mode=WAL`, `synchronous=NORMAL`,
  `CREATE TABLE IF NOT EXISTS` at open. Tables: `metrics_events` (one row per event, indexes on
  `run_id`, `tool_name`, `started_at`) and `metrics_runs` (per-run aggregate, PK `run_id`). Each
  batch insert is one transaction. Read path: `queryEvents({runId?, toolName?, outcome?, limit?})`,
  `getRunSummary(runId)`, `journalMode()`.
- **DB location**: `MT_METRICS_DB`, default `<projectRoot>/.mt/metrics.db`.
- **Disable**: `MT_METRICS=false`. If the DB cannot be opened (missing/broken native addon, bad
  path), exactly one WARN line is logged (`Metrics disabled: ...`) and the run proceeds without
  metrics.
- **Sinks**: `BufferedMetricsRecorder` fans every event out to registered [`MetricsSink`](../integrations.md)
  exporters (fire-and-forget, circuit-broken after 3 failures). Enable with `MT_METRICS_SINKS` or
  `mt.json -> metrics.sinks`; `MT_METRICS=false` disables the DB and the sinks.
- Env var precedence: `process.env` wins over mt.json `env` (same as the rest of the engine).

### `engine/checkpoint.ts`

Checkpoint tree walker. Key functions: `createRootCheckpoint()`, `walkTree()`, `findFirstNonDone()`, `markDone()`, `markFailed()`, `addChild()`.

### Mid-run persist and durable cursors (UC015/UC016)

`persistState()` runs at start/pause/unpause/done/fail **and** mid-run: after every
`runner.persist.every` target writes (mt.json, default 50), at each target-step boundary, and on
pause. Mid-run persists are throttled through a single in-flight write plus a dirty flag
(`schedulePersist`/`drainPersists`); an older snapshot never overwrites a newer one, and a
failure is warn-logged, never thrown. Before serializing, `clampCursorsToCommitted()` maps each
open target's durable write count through the span of every write it pulled: the cursor stops
after the last completed source item, and `cursorWrites` records that count. Hook optional:

- **Append-style file targets** (`jsonl://`, `md://<file>`) stage into `<path>.tmp.<runId>`, flush
  every write (WriteStream callback, then `fsync` from `checkpoint()`) and return the session
  envelope count; rename on `close()` publishes atomically. On resume `open()` truncates the
  staging file to `TargetContext.resumeWrites` (JSONL by line offset, md file mode via an
  `<tmp>.offsets.json` sidecar of per-envelope byte offsets) before appending.
- **Per-file targets** (`chapter://`, `schema-doc://`, `book://`, `review://`) write every
  envelope atomically and return a counter. Auto-numbered filenames seed from the highest existing
  chapter on resume, so replay never overwrites lower chapters.
- **Terminal/stateful sinks** (`console://`, `void://`, `events://`) count accepted envelopes;
  console waits for `drain` under backpressure. These counts pace resume, but the sinks are not
  crash-durable.
- **Process-local targets** (`ephemeral://`/`mem://`, `batch://return`, entity buffers) and custom
  targets that only publish on `close()` omit the hook; the engine keeps their cursors at the
  pre-run position and resume replays.

### `context.json` — persisted run context

`persistState()` writes `.mt/runs/<id>/context.json` next to `state.json`. The payload is an
explicit allowlist (`engine/runner/persisted-context.ts`): `runId`, `pipelineId`, `startedAt`,
`checkpoint`, `artifactsDir`, `chapterSelection`, and a reduced `global` with `project`,
`defaults` and `settings`. Live handles (`logger`, `metrics`, `vault`, `filters`) and
`global.env` are never written. The env holds every `secrets.envFile` value and the merged
process environment, so persisting it would write provider keys and passwords in plaintext.
`settings` values with credential-looking keys are replaced by `***`; `secrets.envFile` stays
readable. The only env value kept is `MT_ONLY_CHAPTERS`, as the dedicated
`chapterSelection` field. `mt resume` reads that field, so a narrowed preview run stays
narrowed. Historical runs keep their old `context.json`; resume still falls back to
`global.env.MT_ONLY_CHAPTERS` for them. Nothing rewrites existing run directories.

### Source cursor (`CheckpointNode.cursor`)

Each pipeline level keeps its source position on its own checkpoint node (root for the top-level
pipeline, `<stepId>/fork-<n>` / `<stepId>/subflow` for a nested one). The cursor counts **source
items**, never target writes: fan-out (`flatMap`, `fork`, `split`, batch) turns one item into many
outputs, so a write count would resume past items whose output never reached the target.

The engine tags every source envelope with an ephemeral `sourceSpan` `{from, through}` (its item
ordinal). Fan-out children inherit `from`; only the last child completes the item (`through`).
Tools carry the span; a tumbling batch spans its whole group, a sliding window completes nothing.
A target sets the cursor to `from` on pull and past the item only when a written envelope
completes it; a full drain sets `start + pulled`. `clampCursorsToCommitted()` applies the same
rule to the durable write count (first uncommitted write's `from`).

On `resume()`, a `source` step calls `source.resume(ctx, cursor)` (skip that many source
envelopes) when the cursor is a number and the source implements `resume`; otherwise it falls back
to `source.start()` and clears the cursor and write count (a full replay re-derives every
position). Targets get `resumeCursor` (source items, resume indicator) and `resumeWrites` (the
durable output count for staging alignment). A partially written item is replayed whole; a
committed one never is. A run whose stream ends without a target records no cursor.

### `engine/git-worktree-source.ts` — Git worktree wrapper

`GitWorktreeSource` and `GitWorktreeTarget` run an inner Source/Target inside a
Git worktree without changing `process.cwd()`. Relative inner URI paths are
resolved onto the worktree directory in `createGitWorktreeSource` / `createGitWorktreeTarget`
before the inner factory is invoked. Absolute inner paths pass through unchanged.
The engine never calls `process.chdir`; concurrent worktree writes are safe.

### `engine/run-lock.ts` — one live writer per project

`Runner.start()` (and the resume path) call `acquireRunLock({ runId, pipelineId, projectRoot })`,
which writes `<projectRoot>/.mt/run.lock` with `O_EXCL`:

```json
{ "runId": "…", "pid": 1234, "startedAt": "…", "cwd": "…", "pipelineId": "…", "processStartTime": "…" }
```

A second live process is refused with `RunLockError` (`run <id> is already writing this project
(pid N, since T) — stop it or set MT_LOCK_IGNORE=1`, exit code 1). `processStartTime` (from
`/proc/<pid>/stat`, when available) keeps a recycled pid from looking alive. A holder that is gone
(or recycled) is reclaimed with a `stale run lock reclaimed` warning and the acquire retries.

Runs inside the **same** process share one lock file (refcount), so `mt run` in parallel mode —
several Runners, one project — is not self-blocking; the file is removed when the last one
releases. The lock is released on `done`, `failed`, any `process.exit`, and `SIGINT`/`SIGTERM`;
when the signal handler exits before the runner does, the lock still goes away through the exit
hook. Signal handlers the caller registered first (`mt run` pauses the pipeline on Ctrl+C) keep
the exit path: the lock never preempts them with exit code 130/143.

`MT_LOCK_IGNORE=1` bypasses acquisition for tooling that deliberately interleaves runs; it logs
`run is unlocked (MT_LOCK_IGNORE=1)` and returns `null` (nothing to release).

### `engine/state-machine.ts` — `RunStateMachine`

State transitions: `pending → running → checkpoint → paused → resumed → done / failed`.
Use `canTransition()` before `transition()`.

A run that throws is marked `failed` (root checkpoint node + run state, both persisted) and the
error is re-thrown — `mt run` / `mt resume` then exit non-zero. `failed → running` is the one edge
out of `failed`: `resume()` re-drives a failed run from its first non-done checkpoint node.

### `engine/cache.ts` — `Cache`

Content-hash keyed memoisation. `computeKey(tool, exchange)` (id + ephemeral variables excluded) → `has/get/set/delete/clear`.

### `store.ts` — `Store`

Atomic file I/O under `.mt/`. All writes: write to temp file → `fs.rename()`. `readJson/writeJson/append/exists/ensureDir`.

### `pipeline-explanation.ts` — pipeline inspection model

`buildExplanation(pipelineFile, pipelineName, projectRoot, options?)` registers the project's
`mt.json` filters, loads the module (via `loadRunnable`) and resolves everything a pipeline would use
— tools, splits, settings, env defaults, retry/concurrency, batch sizes, nested subflows — into
`PipelineExplanation { runnable: ExplainedRunnable, warnings, projectRoot }`. Moved here from the
CLI so `mt explain` and the webui graph share one model; `packages/cli` keeps only the rendering.
It imports the module (top-level code runs), nothing else.

### `pipeline-graph.ts` — UI graph

`buildPipelineGraph(explained)` maps one `ExplainedPipeline` to `{ name, nodes, edges }` purely, with
no I/O. Node ids are `<pipelineId>#<1-based step>`; edges are consecutive. `kind` is the UI vocabulary
(`source | tool | flatMap | tap | subflow | fork | target | events`); `step` keeps the engine type
(`batch` → `subflow`, `split` → `flatMap`, `filter` → `tool`). Policy fields (`retry`, `onError`,
`concurrency`, `cacheable`, `idempotent`, `parallel`) appear only when the explanation carries them.
Nested scopes stay nested on the wire: a `fork` node carries `branches[]` (lane per child pipeline with
`entry`/`exit`, ids prefixed by the fork node id); a `subflow`/`batch` node carries a `container` with the
child `nodes`/`edges` (ids prefixed `<ownerId>::`, recursively). `loc` is emitted when the step records a
call site, so the UI can reveal the editor line.

### `runnable-loader.ts` — load a pipeline or process module

`loadRunnable(filePath, name?, options?)` imports an absolute path and returns its `Pipeline`
(default export, `mt.pipeline`, or a single named one) or `Process`; `collectPipelines(module)` lists
the pipelines a module offers. `LoadRunnableOptions.cacheBust` is passed through to the module loader.

### `configured-filters.ts` — `mt.json` filters

`parseFiltersConfig(config)` validates `mt.json -> filters`; `loadConfiguredFilters(projectRoot,
config.filters)` resolves them into a project-scoped `GlobalContext.filters` map without touching the
process-wide registry. `registerConfiguredFilters`/`resetConfiguredFilterCache` remain deprecated
compatibility shims. Moved from `packages/cli/src/utils/filters-config.ts` (now a re-export).

### `module-loader.ts` — pipeline module imports

`importPipelineModule(filePath, { cacheBust })` is the one seam for importing user pipeline
modules: the single-file binary installs a loader via `setPipelineModuleLoader()`, everything else
uses `import()`. With `cacheBust` the specifier gets a URL **fragment** (`#mt=<key>`) so an edited
file is re-imported (a query string would be swallowed by bundlers as loader options).
