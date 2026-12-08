# Core — stage gate, dependency rule, concurrency

> Part of [the core steering doc](../core.md).

## Stage gate (`gate.ts`)

Generic primitive behind `filter://gate/<name>` (see [filters.md](../filters.md)): a stage decides
whether to run from a JSON **artifact** written by an earlier stage (`quality.json`).

- **Control vs observability** — the artifact is the only control plane: it survives `mt resume`
  and a fresh process. `GATE_EVENT` (`'gate'`) plus the caller's log line are observability only;
  bus events are not persisted.
- **API** — `resolveGateConfig(name, overrides, ctx)` resolves the config (throws when no artifact
  is configured), `resolveGate(artifact, config)` is a pure projection, `gateNeedsWork(plan, n)`
  answers per-chapter work, and `readGatePlan(name, exchange, ctx, uriOverrides?)` composes config
  resolution + file read + projection. `GATE_EVENT` / `GateEventPayload` describe the decision.
- **Resolution chain (first wins)** — artifact: exchange variable `gate.artifact` → `meta.gate.artifact`
  → URI override → env `MT_GATE_<NAME>_ARTIFACT` → `settings["gates.<name>.artifact"]`. Force:
  variable → `meta.gate` → URI override → env `MT_GATE_<NAME>_FORCE` (`'true'`/`'false'`) →
  `settings["gates.<name>.force"]` → `gates.<name>.forceEnv` matching `gates.<name>.forceValue` →
  `false`. `<NAME>` upper-cases the gate name and replaces non-alphanumerics with `_`. Env is
  `{ ...process.env, ...ctx.run.global.env }`.
- **Why lazy** — nothing is read at module load, so a rerun in the same process sees fresh env,
  settings and artifact. No run-keyed globals or one-shot flags; the only module state is the read
  cache.
- **Decision** — `skip = !forced && verdict !== active`; a missing/unreadable/malformed artifact
  file is not an error (verdict `'missing'`, skip unless forced). A missing artifact *config* throws
  with the chain.
- **Artifact addressing** — absolute path, project-relative path (`project.root`), `md://` URI, or
  `@alias` resolved through the URI registry (alias expansion failure falls back to the raw string).
- **Cache** — parsed JSON keyed by `(resolvedPath, mtimeNs, size)` with `statSync(..., { bigint: true })`;
  a rewritten artifact invalidates itself. Missing files are never cached.

## Adding a New Built-in Source

1. Create `packages/core/src/builtins/<scheme>-source.ts` implementing `Source<T>`
2. Register in `uri.ts` via `registry.registerSource('<scheme>', factory)`
3. Write tests in `packages/core/tests/`
4. Export from `src/index.ts`

## Dependency Rule

`core/` has **zero** external runtime dependencies beyond Node.js stdlib — the one exception is
`better-sqlite3` for the metrics store (optional at runtime, lazily loaded, `bun:sqlite` under Bun);
see [metrics.ts / metrics-store.ts](engine.md#metricsts--metrics-storets--run-metrics-sqlite-wal). No `axios`, no `zod`, no framework deps.

---

## Checkpoint Tree Replay Rules

The checkpoint tree is walked depth-first. Nodes marked `done` are skipped. The first non-done node is resumed. Sequential fork envelopes are ordered by status: a later envelope (e.g. `fork:2`) is **not** started until all earlier siblings (`fork:0`, `fork:1`) reach a terminal state (`done` or `failed`), preventing out-of-order side effects across envelopes. Parallel fork branches (`<stepId>/fork-<n>/branch-<m>`) are created together and all settle before the parent continues or fails. A resumed run re-executes the fork step from the persisted source cursor, like any other stream step.

## Concurrency Primitives

- **In-process**: per-step limiter (`p-limit`-style), configurable via URI query param (`concurrency`), DSL, or global defaults. Tools always run in-process via `tool.invoke()`.
- **Fork (`.fork` / `.forkSync`)**: both operate **per parent envelope**.
  - **Sequential** (`.forkSync(...pipelines)` — one chained step per branch): feeds the envelope into
    `buildStream(child.steps, [envelope], childCtx)` and merges the child's output back into the
    parent stream. One checkpoint node per envelope (`<stepId>/fork-<n>`). A `target` inside the
    child makes it a sink: results are written there and nothing flows back to the parent.
  - **Parallel** (`.fork(...pipelines)`): starts every branch concurrently for the envelope
    with `Promise.allSettled`, each branch draining its own cloned stream. Each branch gets a
    `structuredClone` envelope with `item` relinked to its cloned `item` variable, so in-place
    mutation cannot leak across branches. Branch outputs are buffered, then emitted in branch
    declaration order after every branch settles (parent 0's branches first, then parent 1's,
    ...). Checkpoint nodes are `<stepId>/fork-<n>/branch-<m>`, created in declaration order
    before the concurrent work. Any rejection fails the run after all branches settle.
- **Subflow (`.subflow`)**: in-process, same Runner. The pipeline form has two modes selected by
  what the sub-pipeline declares — **never** by URI scheme:
  - **Inline** — sub-pipeline has no `source` step (steps only). Its steps are spliced into the
    parent stream, so data flows parent → child → parent.
  - **Self-contained** — sub-pipeline declares its own `source`. It runs as a nested pipeline on
    its own data after the upstream stream is consumed; the parent stream passes through unchanged.
    Subflows therefore run in declaration order, and an orchestration-only parent (no `source` /
    `target` of its own) is valid.
- **Split-form subflow** — `.subflow('paragraphs://', pipe)` and `.subflow('#paragraphs', pipe)`
  are two spellings of the same registry lookup (likewise `chunks`, `lines`, `words`, `tokens`
  and `series`); bare `'paragraphs'` is rejected, and a URI with a path like
  `'paragraphs://ladder'` also resolves by scheme. The call pushes the internal `split` step:
  inline, same Runner, 1→N. The child pipeline runs synchronously as a side branch — the parent
  envelope passes downstream unchanged after its children are processed. One nested child run
  spans the whole step, so a buffer target inside the child opens exactly once (reset at stage
  start, append per envelope); a child without a target gets `void://` injected at definition
  time (resolved at run time, so defining a pipeline needs no registered `void://` waypoint).
  The checkpoint node is `<stepId>/split-branch`. It is deliberately **not** `.fork()`: a split
  is a 1→N transformation of the current stream, while `.fork()` runs whole branches per
  envelope. Publishing into an entity buffer is explicit: `.to('<scheme>://<namespace>')` inside
  the child, read back with `.from('<scheme>://<namespace>')`.
  The `series` splitter is document-aware: it parses with `readChapterDoc`, emits numbered
  `ChapterDoc` parts via `writeChapterDoc` only when the chapter is large enough (or a custom
  `shouldSplit` allows it), and otherwise returns the original markdown as one item.

The batch subflow `.subflow('batch://[tumbling|slide][?size=N][&slide=true|false]', pipe)` is the
fan-in twin of the split form: it groups envelopes into `items[]` packages and runs `pipe` once per
package. A bare `batch://` resolves its size at run time from `MT_BATCH_SIZE` (process.env >
mt.json env > `defineProcess().config({ env })`), falling back to `DEFAULT_BATCH_SIZE` = 5; an
explicit `?size=` / `?batchSize=` always wins and stays validated at definition time. Packages
flush at that size and the remainder flushes at end of stream; `batch://slide` (or `?slide=true`)
moves one item per arrival instead, so consecutive packages overlap. `?slide=` wins over the mode
segment, and `batchSize` is accepted as an alias of `size`. Definition time rejects an unknown
mode segment, an unknown query key or a non-boolean `slide` with `TypeError`, and a
non-positive/non-integer size with `RangeError`; an invalid `MT_BATCH_SIZE` fails the batch step
with an error naming the env var. `batch://group` and `batch://return` in the subflow
source position are a `TypeError` — they are child-side views only; `batch://members` is
also accepted there as shorthand for a member child (see below). Grouping and the scope
state live in memory (`groupStream` on the Runner side, `createBatchScope` in
`packages/core/src/batch-scope.ts`); the Runner-side grouping keeps a defensive fallback to size 1
for unchecked step configs.

### Batch subflow: `.subflow('batch://...', pipe)`

```typescript
const titles = definePipeline({ id: 'translate-titles' })
  .use(extractTitles)        // item = the package array, items = the same array
  .use(translateTitles)      // one call for the whole package
  .use(applyTitles)          // returns the patched package; members patched in place

definePipeline().from('md://./chapters/en')
  .subflow('batch://?size=5', titles)
  .to('chapter://./chapters')
```

- The package reaches the child as its INPUT stream: one exchange with `id` `batch-<...>`,
  `item` = the member payloads, `items` set, and the original members carried in the ephemeral
  `batchMembers` variable. A child therefore starts with `.use(...)` and must not declare its own
  `.from()`; the only allowed source is a child-side `batch://` view.
- A child without a target gets `.to('batch://return')` injected, so the package is handed back to
  the scope. The URI resolves at run time, so defining a pipeline needs no registered views.
- The OUTER stream continues with the ORIGINAL member envelopes (own id, meta, variables, order),
  patched by what the child committed. Group output: its CHANGED variables are stamped on every
  member; when its payload is an array of the same length as the package, member `i` receives
  `items[i]` (zip by index). An explicit member commit by id wins over that zip. A payload of a
  different length commits no payload. A child that never commits leaves members unchanged
  (warning logged).
- A child with its own `.to(<uri>)` is a sink: it writes there and nothing flows back to the
  parent members, same as a split child. The parent stream still continues downstream (and is
  drained when the parent has no target).
- `batch://members` in the subflow source position is shorthand for a member child: a
  source-less child gets `.from('batch://members')` injected, so its tool chain runs once per
  member (the return target is still injected). An explicit `batch://members` child source is
  accepted unchanged; a child starting from `batch://group` is a `TypeError`.
- Advanced child-side views: `batch://group` (the package as one exchange), `batch://members`
  (every member as its own exchange, own id/meta/variables) and `batch://return` (commit). A child
  may chain stages, e.g. `.from('batch://group')...to('batch://return').from('batch://members')...to('batch://return')`
  — `.to()` returns the builder for that. Commit rules: a group exchange (id = package id) keeps
  only its changed variables and stamps them on every member (its payload is handled by the zip
  above); a member exchange replaces that member by id; anything else is an error.
- Checkpoint: one node `<stepId>/batch-<n>` per package; a failing child step fails the run under
  the usual retry/error policies and marks the node `failed`.
- Resume: package grouping, the members and the scope state are in memory only, never persisted.
  The outer source cursor advances only when an outer target write completes the source items the
  package covers, so after a crash the package is re-formed from the source and the child replays
  for it — scope work is re-done, not restored.
- `unbatchExchange` is internal machinery behind `batch://members`; there is no `.unbatch()` /
  `.window()` DSL op.
