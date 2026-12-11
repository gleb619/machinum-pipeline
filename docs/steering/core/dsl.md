# Core — DSL: PipelineBuilder and defineProcess

> Part of [the core steering doc](../core.md).

## DSL

### `dsl.ts` — `PipelineBuilder`

Fluent chain. The builder itself implements `Pipeline`, so it can be a `default export` without calling `.to()`.

```typescript
definePipeline()
  .from('chunks://ladder')
  .subflow('#paragraphs', paragraphPipe) // 1→N split; same as 'paragraphs://' (bare 'paragraphs' is rejected)
  .flatMap((item) => [...])
  .tap((env) => { /* logging: receives the full Exchange incl. meta + variables; async OK */ })
  .tap((ex) => log.info('msg', { key: value })) // `log` from '@mt/core': standard line, INFO default
  .log('debug')             // sugar over .tap(): '<ISO-ms> [INFO] [debug] <id> <item>'
  .use(myTool)
  .subflow(otherPipeline)   // inline nested pipeline, same Runner
  .filter((ex) => typeof itemOf(ex) === 'string') // inline predicate → engine-internal `filter` step
  .subflow('filter://no-repetition?min=8') // named filter from the filter registry
  .fork(branchA, branchB, branchC) // parallel: branches per envelope, deterministic merge
  .forkSync(subPipeline)    // sequential: child pipeline per envelope, checkpoint subtree
  .subflow('batch://?size=5', batchPipe) // fan-in: packages of 5 run through batchPipe
  .to('md://./output.md')
```

**DSL method reference:**

| Method | Signature | Effect |
|---|---|---|
| `definePipeline()` | `definePipeline({ id?, retry?, onError?, defaultSlot? }?, ...templates)` | Entry point — creates the builder. `id` defaults to the pipeline filename (parent dir for `index.ts`/`pipeline.ts`); defaults: `retry { max: 3, backoffMs: 1000, strategy: 'exp' }`, `onError: 'fail-run'`. Extra `templates` are [slot templates](slots.md) applied outermost-first at materialization. |
| `pipe()` | `pipe<I, O>(config?)` | Same builder, child-oriented name for a subflow child: `pipe({ id: 'titles' }).use(...)` inside `.subflow('batch://?size=5', pipe())`. No separate semantics — see `definePipeline()`. |
| `defineProcess()` (process form) | `defineProcess(pipelines, { id?, mode? }?)` | Wraps pipelines into a runnable process (`mode` defaults to `'sync'`); call `await proc.run()`. `.parallel(true\|false)` returns a copy with the mode switched. |
| `.from()` | `.from(Source<T> \| string)` | Sets the Source. URI string (resolved via the registry; a named `mt.json` alias defers to the Runner at run time) or instance (carried through as-is — what lets `defineWaypoint` wrappers reach the run). |
| `.use()` | `.use(tool)` / `.use(tool, { retry?, onError? })` / `.use(tool, paramsFn)` | Appends a tool step; the tool's output feeds the next step. Per-step `retry`/`onError` overrides beat pipeline + `mt.json` defaults. A `paramsFn` (`(env, ctx) => Exchange \| void \| Promise<…>`, second argument when it is a function) transforms the incoming exchange (e.g. `withMeta`) just before the tool's `invoke` — applied first, then the pipeline's interceptors; it runs inside the step's retry/error policy with the tool's `ToolContext`, and returning void keeps the incoming exchange. |
| `.useAll()` | `.useAll(...tools)` | Sugar for `.use(a).use(b).use(c)` in order. |
| `.tap()` | `.tap((ex) => void \| Promise<void>)` | Observing side-effect (logging, metrics). Receives the full `Exchange` (meta + variables); the stream passes through unchanged. |
| `.log()` | `.log(label?, { level? }?)` | Console-logging sugar over `.tap()`. Emits one standard log line per envelope: `<ISO-ms> [<LEVEL>] [<label>] <exchange id> <item>`; `label` defaults to the pipeline id. DSL level `'log'` maps to severity `info`; `'info'`/`'warn'`/`'error'`/`'debug'` map to themselves. String items pass through truncation (`truncate: true` default); non-string items render single-line (primitives via `String()`, objects via compact `JSON.stringify` with a `String()` fallback). Stream unchanged. |
| `.before()` | `.before((ex, ctx) => Exchange \| void \| Promise<…>)` | Register a `before` interceptor wrapping every `.use()` tool invocation. Runs before the tool invoke; return a (possibly modified) exchange to feed the tool instead of the incoming one, or void/omitted to keep it. Throwing skips the tool invoke — the error follows the step's normal retry/error policy. Registrations stack, run in registration order. |
| `.after()` | `.after((ex, ctx) => Exchange \| void \| Promise<…>)` | Register an `after` interceptor wrapping every `.use()` tool invocation. Runs after a **successful** invoke only — never when the tool or another interceptor failed (including after retries are exhausted). May return a modified exchange to pass downstream. Registrations stack, run in registration order. |
| `.around()` | `.around((ex, ctx, next) => Promise<Exchange>)` | Register an `around` interceptor — middleware style, like koa. `next(ex)` invokes the remaining around interceptors (onion-nested, first-registered outermost) and finally the tool itself; the return value is the (possibly replaced) output exchange. Supports async work, timing, catching errors and swapping exchanges. |
| `.flatMap()` | `.flatMap((item) => R[] \| Promise<R[]>)` | Fan-out: one item → many downstream items. Cardinality 1→N. The producer may return the array directly or a promise of it — the Runner awaits the result, so both shapes run identically. |
| `.filter()` | `.filter(predicate)` / `.filter<T>((ex, ctx) => ex is Exchange<T>)` | Inline keep/drop predicate → one engine-internal `filter` step (no registry entry, no child pipeline; named `inline:<pipelineId>#<ordinal>`, mirrored in `uri`). The type-guard overload narrows the builder's item type. A non-function argument (a URI or a registered `Filter`) is a `TypeError` pointing at `.subflow('filter://…')` — the named form. Contract, batch and `prepare` semantics: [filters.md](../filters.md). |
| `.subflow()` | `.subflow(pipeline)` / `.subflow(source, pipeline)` / `.subflow('filter://…')` | Pipeline form: inline nested pipeline, same Runner. A steps-only child has its steps spliced into the parent stream (inline transform); a child with its own `source` is self-contained — it runs once after the upstream drains and leaves the parent stream untouched. Split form: resolve the registered `Splitter` for the source URI's scheme and fan the parent stream out 1→N; the child pipeline runs synchronously as a side branch and the PARENT stream passes through unchanged. `'paragraphs://'` and `'#paragraphs'` are equivalent (bare `'paragraphs'` is rejected), likewise for `chunks`, `lines`, `words`, `tokens` and `series`. Publishing into an entity buffer is an explicit target: the child writes with `.to('<scheme>://<namespace>')` (reset at stage start, append per envelope) and the next stage reads `.from('<scheme>://<namespace>')`; a child without a target gets `void://` injected. Definition-time validation: the second argument must be a pipeline and must not declare its own `.from()`. The splitter receives the full `Exchange`; one child envelope per returned entity. Batch form: `.subflow('batch://[tumbling\|slide\|members][?size=N][&slide=true\|false]', pipeline)` groups the parent stream into `items[]` packages (a bare `batch://` takes its size from run env `MT_BATCH_SIZE` — process.env > mt.json env > `defineProcess().config({ env })`, default `DEFAULT_BATCH_SIZE` = 5; an explicit `?size=`/`?batchSize=` wins and is validated at definition time, remainder flushed at end) and runs the child once per package — a **batch subflow**, see below. `batch://members` as the source is shorthand for a member child: a source-less child gets `.from('batch://members')` injected, and the return target is still injected. Filter form: `.subflow('filter://<name>[/<pos>…][?<key>=<value>…]')` pushes the same engine-internal `filter` step as `.filter()` — no child pipeline (a second argument is a `TypeError`), a code-registered name (or alias) resolves with its params validated at definition time, anything else stays pending and resolves at step initialization, where `mt.json` `filters` may have registered it. See [filters.md](../filters.md). |
| `.fork()` / `.forkSync()` | `.fork(...pipelines)` / `.forkSync(...pipelines)` | `.fork()` runs every branch CONCURRENTLY per parent envelope via real `Promise.allSettled`, each on its own isolated deep-cloned envelope; branch outputs are buffered and merged in declaration order (all of parent 0's branches, then parent 1's, ...), and any branch failure fails the run after all branches settle with the first failure in declaration order. One checkpoint node `${stepId}/fork-<n>/branch-<m>` per parent/branch is created in declaration order before work starts. `.forkSync()` pushes one sequential fork step per branch (chained): each parent envelope runs branch 1 to completion, then branch 2, ..., each on its own nested checkpoint node (`stepId/fork-N`), merging results back in arrival order. Both forms validate at definition time: every argument must be a pipeline and must not declare its own `.from()` (branches receive envelopes from the parent stream). A branch without a target merges back into the parent stream; an explicit `.to()` redirects it. |
| `.to()` | `.to(Target<T> \| string)` | Sets the Target (URI string or instance, like `.from()`) and ends the stage → the builder, which doubles as the `Pipeline`; a further `.from()` starts the next stage (used by batch children: the group stage, then the members stage). Optional: the builder itself implements `Pipeline`, so subflow-only orchestration exports need no `.to()`. |

- **Source locations:** every builder call that appends a step (`.from`, `.use`, `.to`, `.tap`, `.flatMap`, `.fork`, `.forkSync`, `.subflow`, `.filter`) stores `loc: { file?, line, column? }` on the `PipelineStep` — captured from the call stack by `dsl/loc.ts#callerLoc()` at module load. `buildPipelineGraph` copies it onto `PipelineGraphNode.loc`, so the webui graph and the VS Code editor map a cursor line to a node (Run/Replay-at-cursor). Synthetic injected steps (`void://`, `batch://return`, `batch://members` source) carry no `loc`.

### Processes

`defineProcess(pipelines, { id?, mode? })` (the process form of `defineProcess`) returns a
`ProcessBuilder` with `{ kind: 'process', id, pipelines, mode, parallel(flag?), run(ctx?, options?) }`.
Each pipeline gets its own Runner/run id; all share one `GlobalContext`. `mode` defaults to `'sync'`
(sequential, declaration order, stops on the first failure). `'parallel'` starts every Runner and awaits
`Promise.all` over them; a failure rejects the run. With no context arg `run()` calls
`loadGlobalContext(process.cwd())`.

`proc.parallel(true)` (default flag) / `proc.parallel(false)` return a **new** process with the same id,
pipelines, and env config and the changed mode — the original is never mutated. An empty array or a
pipeline without a string `id` and `steps` array throws `TypeError` at definition time. Use
`isProcess(value)` / `isPipeline(value)` as type guards; a setup-only `defineProcess()` builder
(no pipelines array) is NOT a runnable process and `run()` on it throws.

`ProcessRunOptions` extends `RunnerOptions` with `onRunner?: (runner, pipeline) => void`, called once per
pipeline after `runner.start()` has minted the run id (synchronously) and before the run is awaited.

```ts
export const all = defineProcess([pipelineA, pipelineB], { id: 'all' }) // sync by default
await all.parallel(true).run(ctx, { onRunner: (runner, pipeline) => log(pipeline.id, runner.getRunId()) })
```

A process is usually the module's default export; `mt run <file>` runs it as declared. Without a default
process, a default pipeline runs alone; only a module with neither gets an implicit process (see
[cli.md](../cli/pipeline-loading.md)).

### `dsl.ts` — `defineProcess()`

`defineProcess()` — process-level setup builder: `.install(...)` runs installers at module load,
`.config({ env })` declares pipeline-scoped env defaults (also applied to every pipeline of the process
form), `.pipeline(p)` is the terminal step returning the pipeline for the default export.

`defineProcess(pipelines, { id?, mode? })` — process form: wraps several pipelines into one runnable
entity (one Runner/run id each, shared `GlobalContext`); `.parallel(true|false)` switches mode
immutably (default `'sync'`). Full contract in [Processes](#processes). `process.ts` holds the
`Process`/`ProcessMode`/`ProcessRunOptions` types plus the `isProcess` guard; `isPipeline` lives in
`dsl.ts`.

**Tool composition** (all optional; plain `Tool`s and `.use()` unchanged):

- `chain(name, ...tools)` — one `Tool` running tools sequentially (output envelope feeds next).
- `builder.useAll(a, b, c)` — sugar for `.use(a).use(b).use(c)`.
- `defineComposableTool({ name, version, description, slots })` — tool built from named, ordered slots
  (object key order = run order), each slot itself a `Tool`. `tool.with({ slot: Tool | fn })` returns a NEW
  tool (immutable; the default export is never mutated); unknown slot names throw.

```typescript
.use(schemaDocWriter.with({ emit: myMockEmit }))   // keep build, swap emit
```

Slot rule: put pure build logic in one slot and I/O/emit (e.g. the `mdOutputs` variable) in another so authors can swap either.

**Waypoint composition** (`defineWaypoint(base, hooks)`) — wrap an existing Source/Target (instance or URI string) with
lifecycle/filter hooks, no engine changes:

- Source hooks: `onStart(ctx)`, `filter(env)` (return false to drop), `onItem(env)` (kept envelopes only).
  `resume` exists on the wrapper only if the inner source has one; same filter applies on resume.
- Target hooks: `onOpen(ctx)`, `filter(env)` (false skips the inner write), `onWrite(env)` (written ones only), `onClose(ctx)`.
- `checkpoint(ctx)` is forwarded ONLY when the inner target implements it — the wrapper never invents one.
- `uri`/`lifestyle` pass through unchanged. Hook errors propagate.
- Pass INSTANCES (e.g. `defineTarget('md://…')`) as the base for a real run: `.from()`/`.to()` carry
  Source/Target instances through to the Runner instead of re-resolving the URI from the registry.

```typescript
// Source: keep only items matching a predicate
const filtered = defineWaypoint<Chapter>('jsonl://./chapters.jsonl', {
  filter: (env) => itemOf(env).title.startsWith('Part 1:'),
})

// Target: lifecycle hooks around an existing target
const observed = defineWaypoint<Chapter>(target('md://./out'), {
  onWrite: (env) => console.log('wrote', itemOf(env).id),
})
```

**Process-level setup** — `defineProcess()` (same module) wraps a pipeline default export with
module-load-time installers: `.install(...)` accepts side-effect functions or `{ install() }` objects
(e.g. `mockLlm(...)` from `@mt/tools` registering a process-wide mock LLM provider) and applies them
immediately; `.pipeline(p)` returns the pipeline unchanged. Shape:
`defineProcess().install(mockLlm({ source })).pipeline(definePipeline().from(…))`. Factories resolve
installed providers at invoke time, so load-time install covers the whole run. See
[../guiding/mock-tools.md](../../guiding/mock-tools.md).
