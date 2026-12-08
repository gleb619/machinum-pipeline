# Lifecycle — working, events, finish

> Part of [the lifecycle guide](../lifecycle.md).

## 7. Phase 8 — WORKING

`executeSteps()` → `buildStream(pipeline, null, runContext)` builds a lazy async-iterator chain and
`drainStream()` pulls it. Steps are a recursive fold; `fork` / `subflow` call `buildStream` again.

```mermaid
sequenceDiagram
  autonumber
  participant R as Runner
  participant Reg as URI registry
  participant S as Source
  participant T as Tool(s)
  participant C as Cache
  participant G as Target
  participant FS as .mt/runs/<id>

  R->>Reg: expandAliases(uri, settings.uris)  (@alias → scheme://…)
  R->>Reg: resolveSource(uri)  (or step instance)
  alt cursor in checkpoint & Source.resume
    R->>S: resume(ctx, cursor)
  else
    R->>S: start(ctx)
  end
  loop each Exchange (pulled by target)
    S-->>T: Exchange
    T->>C: tryCacheGet (only if tool.cacheable)
    alt hit
      C-->>T: cached Exchange (id restored)
    else miss
      T->>T: withRetry(tool.invoke(ex, ToolContext))
      Note over T: LLM tools: resolveLlmConfigFromCtx → vault ref expand
      alt failed after retries
        T->>FS: onError: fail-run=throw / skip-item / dead-letter.jsonl
      end
      T->>C: cache.set (best-effort)
    end
    T-->>G: Exchange
    G->>G: write(ex)
    R->>FS: schedulePersist() every N writes (default 50)
  end
  Note over R,G: step stream dry → emitEvent('step-done', stepId)
  R->>G: close()  (commit, temp→rename)
  R->>FS: step-done event + persist
```

Key rules while working:

- **Pull-based:** the target drives the pipeline. Source items are only produced as fast as the sink
  consumes them (back-pressure); `step-done` for upstream steps is emitted as their streams run dry,
  before the sink's own `step-done`.
- **Target lifecycle:** `open()` → `write()`* → `close()` (close in `finally`, then untrack). Temp+rename
  targets publish on `close()`.
- **Mid-run persist:** every `runner.persist.every` writes and at each target-step boundary. One
  in-flight write + dirty flag; the persisted source cursor stops after the source items whose
  outputs all committed (`Target.checkpoint?()` mapped through each output's source span), so a
  crash never skips unflushed output.
- **Auto-commit:** `?commit=on-close` on a target URI → `autoCommit` stages only that target's output
  path after close. A slot-bound target is wrapped in an in-place `git://` endpoint
  (`git://?inner=<target>&commit=on-close`), so the wrapper commits instead and the Runner opts out —
  same scoped pathspec, plus a generated message (`meta.commitMessage`) and the
  `.mt/history.jsonl` fallback outside a repository (see
  [waypoint](../../steering/waypoint/git.md)).
- **Retry / error:** merge order tool step > pipeline > global (`mt.json defaults`).
  `fail-run` aborts → `failRun()`. `skip-item` and `dead-letter` return `undefined` and the item drops.
- **Cache** is purely an optimisation: key or read/write errors degrade to a miss with a warn log.
- **Per-step logs:** `.mt/runs/<id>/logs/<stepId>.log`, best-effort (write errors swallowed).

### Vault resolution inside a tool (lazy)

Tools never read vault files. At invoke time an LLM tool calls
`resolveLlmConfigFromCtx(toolCtx, { input, tool, meta })`, which reads `ctx.run.global.vault`,
`settings`, `env`, `routerUrl` and merges layers:

```text
input > tool option > exchange llm var/meta.llm > mt.json settings (llm.*)
      > vault ref (llm.use / MT_LLM_USE → vault://entry[/model]) > provider env > preset defaults > generic MT_LLM_* env
```

The vault ref (`vault://<entry>[/<model>]` or `@vault/<entry>[/<model>]`) expands into **one** layer
(provider, baseUrl, apiKey(s), headers, model = ref model ?? entry.defaultModel) placed right below the
layer that carried the ref. Failure modes: no vault loaded, unknown entry (lists available names),
model not in entry, or a higher layer pinning a different provider — all error without printing secrets.
Resolved secrets never reach `meta`, checkpoints, logs, or `sources` (reported as `vault:<entry>`).

---

## 8. Events

Two channels, one ordering rule: **`state.json` write → `events.jsonl` append → in-process listeners**.

| `RunEventType` | When | Extra |
|---|---|---|
| `started` | `start()` persisted initial state | — |
| `step-done` | a step's stream ran dry / target finished / nested fork-subflow completed | `stepId` |
| `paused` | `pause()` persisted | — |
| `resumed` | `unpause()` / `resume()` back to `running` | — |
| `done` | terminal `done` persisted | — |
| `failed` | `failRun()` persisted | `error` |

```mermaid
sequenceDiagram
  participant Runner
  participant State as state.json
  participant Log as events.jsonl
  participant L as ctx.events / subscribeEvents listeners
  participant BE as @mt/webui (tail → SSE)

  Runner->>State: persistState() (atomic)
  Runner->>Log: Store.append(event line)  (append-only)
  Runner-->>L: publishEvent (fire-and-forget, not awaited)
  Log-->>BE: tailer reads line → SSE to UI
  Note over L: listener throw/reject → warn 'run event listener failed', never fails the run
```

- Listeners: `runner.subscribeEvents(fn)` (returns unsubscribe), or `RunnerOptions.events`.
  Sources/targets get a read-only `ctx.events` facade (`{ subscribe }` only).
- A tailer therefore never sees an event ahead of persisted state.
- Hook scripts are separate Runners ⇒ separate `runId`s and separate event logs.

### Named events — the process-wide bus

Besides the run lifecycle, `@mt/core` runs **one event bus per process**. Pipelines talk to each
other through named channels without knowing that the other pipeline exists.

```typescript
import { emitEvent, subscribeEvent } from '@mt/core'

emitEvent('chapterReady', { chapter: 3, title: 'The Quiet Harbour' })
const off = subscribeEvent('chapterReady', (event) => log.info('got', event))
```

- `BusEvent` = `{ type, ts, runId?, stepId?, error?, payload? }`.
- A subscriber first receives the channel's **history** (the last 100 events), then live events.
- A channel **closes** when every run that published on it has ended (`done`/`failed`) — that is
  what ends an `events://` subscriber of a custom channel. Publishing again reopens the channel.
- Lifecycle events are published to the bus too, but they never keep a channel open.
- A subscription to a **lifecycle** event (`events://started`) ends with the last *other* run of the
  process — a lifecycle subscriber can never wait for its own `done` (the run ends only after the
  stream closed).

The `events://` **source** is the URI front of the bus: `events://<channel>` subscribes to a custom
channel, `events://started` (and the other lifecycle names) subscribes to that lifecycle event,
`?only=a,b` filters lifecycle types, and `?limit=N` / `?timeout=<ms>` end the stream. The
`events://` **target** stays run-scoped — it logs the lifecycle lines of its own run.
To publish custom events without a `.tap()`, write `.to('emit://<channel>')`; the
`emit://` target is the write-side counterpart of the `events://` source.

The generated `slots/metrics.ts` template adds the `metricsAround` interceptor, which publishes one
**`metrics`** bus event per tool invocation:
`{ runId, pipelineId, stepId, stepName, outcome, durationMs, count, totalDurationMs, errorMessage? }`.
It only publishes — the engine's `MetricsRecorder` (SQLite `.mt/metrics.db`) stays the store. Aggregate
the stream with an `events://metrics` source; `count`/`totalDurationMs` are running totals for the
enclosing run + pipeline.

### No target? `void://`

A root pipeline with a source but no target is valid: the Runner appends a `void://` target that
discards the envelopes (and counts them, so the checkpoint stays honest).

---

## 9. Phase 9 — FINISH

Three exits from WORKING:

| Outcome | Trigger | State | Event | CLI follow-up |
|---|---|---|---|---|
| **Success** | stream drained | `done` | `done` | `✅ Pipeline complete. Run ID: …` |
| **Failure** | step throws (`fail-run`) or source/target error | `failed` | `failed` + `error` | `❌ Pipeline failed: …` (+ native-addon / package hint), `scripts.error` hook, exit 1 |
| **Pause** | `SIGINT` | `paused` | `paused` | `runner.pause()` → `scripts.stop` → `scripts.exit` → flush → `⏸ … mt resume <runId>` → exit 0 |

On success/failure, `markRunDone()` / `failRun()` also `flushPersists()` (terminal flush is best-effort).
Failure marks the root checkpoint node failed so a resume knows where to continue.

---
