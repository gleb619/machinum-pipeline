# Core — filters, URI registry, HTTP listener

> Part of [the core steering doc](../core.md).

## Filters, URI registry, HTTP listener

### `filters.ts` / `filter-uri.ts` — named `filter://` filters

`filters` is the process-wide `FilterRegistry`: filters and aliases share one namespace, entries are
frozen by `register()`, a duplicate name is a `TypeError`, re-registering the same definition (same
builder origin) is a no-op. `defineFilter()` / `defineFilterAlias()` are the fluent builders.
`resolveFilter()` expands alias chains (capped at `MAX_URI_ALIAS_DEPTH` = 10, cycles rejected) and
coerces the declared params; `tryResolveFilter()` is the non-throwing form the DSL uses so an unknown
name stays pending and resolves at step initialization (where `mt.json` `filters` may have registered
it). `filter-uri.ts` holds the grammar — `FILTER_NAME_PATTERN`, `parseFilterUri()`, the `filterOp()`
error label — parsing through `registry.parse()` while registering **no** URI scheme: `filter://` is a
DSL sub-source, never a `.from()`/`.to()` target. `.subflow('filter://…')` compiles through
`filterStep()` to the engine-internal `filter` step that `Runner.filterStream()` executes. Distinct
from the `defineWaypoint` `filter(env)` hook, which gates a source read / target write.
Implementations, semantics and the `FT###` catalogue: [filters.md](../filters.md).

### `uri.ts` — `UriRegistry`

Singleton `registry`. Sources and targets registered by scheme (plain scheme → factory); resolved by
`resolveSource(uri)` / `resolveTarget(uri)`. A scheme factory may wrap another scheme internally (e.g.
`git://` resolves `?via=<scheme>` itself), but the registry maps one scheme to one factory.
Named URI aliases from mt.json (`"uris": { "en": "md://./chapters/en" }`)
expand `'@name'` strings (e.g. `.to('@en')`) at resolution time (in `resolveSource`/`resolveTarget` via optional settings, and in the
Runner, which has `GlobalContext.settings`). Alias chains are capped at
`MAX_URI_ALIAS_DEPTH` (10) with cycle detection.

The same registry also holds splitters, keyed by entity/buffer URI scheme:
`registerSplitter(scheme, splitter)`, `hasSplitter(scheme)`, `resolveSplitter(schemeOrUri)` and
`getSplitterSchemes()`. Resolution accepts `'<scheme>://'` (or a path form) and the `'#<scheme>'`
shortcut; a bare `'paragraphs'` is rejected so buffer references stay visibly distinct from
pipeline ids and tool names. `'paragraphs://'` / `'paragraphs://ladder'` and `'#paragraphs'`
resolve the same splitter; a missing splitter error lists the known schemes. A pipeline names the
scheme in `.subflow(...)`; `@mt/tools` registers `chunks`, `paragraphs`, `lines`, `words`, `tokens`
and `series` at module load.

Entity buffers register a write side separately:
`registerBufferWriter(scheme, factory)`, `hasBufferWriter(scheme)`,
`resolveBufferWriter(scheme, namespace)` and `getBufferWriterSchemes()`. The explicit buffer
Target that `@mt/waypoint` registers per entity scheme shares this writer, so a split-form
subflow child publishing with `.to('<scheme>://<namespace>')` resets on open (once per
stage) and appends per envelope.

All split implementations share the `Splitter<O>` interface from `types.ts`
(`{ name, split(env: Exchange<unknown>, ctx?: SplitterContext): O[] | Promise<O[]> }`) but keep
their own logic. The Runner passes `{ run }`, so a splitter can resolve run-scoped settings and
tunable constants (`ctx.run.global.env` / `settings`) the same way a tool does.

### `http-listener.ts` — shared HTTP listener registry

`acquireListener(host, port, factory?) -> Promise<ListenerLease>` returns one `http.Server` per
compatible `host:port`, refcounted across callers in the process. Its routes dispatch by exact
pathname; `addRoute('*', handler)` is the fallback (`mt serve` mounts its h3 app there). A lease's
`release()` removes every route it mounted and closes the server only after the last lease.

- **Host match** — same port and identical hosts share; a listener bound to `0.0.0.0`/`::` also
  covers a loopback request. Explicit different interfaces on one port stay separate.
  `localhost` normalizes to `127.0.0.1`; `port: 0` always creates a fresh listener.
- **Concurrency** — concurrent acquires for one `host:port` share a single in-flight bind.
- **Errors** — a foreign process on the port rejects with `EADDRINUSE` naming `host:port`.
- **Layering** — registry lives in `core/` so both `@mt/waypoint` (`hs://` sources) and
  `@mt/webui` (`mt serve`) use it without either importing the other.
