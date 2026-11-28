# Core — types, contexts, config, tool CLI, sync

> Part of [the core steering doc](../core.md).

## Types, contexts, config, tool CLI, sync

### `types.ts`

Core interface shapes (`I`/`O` are **payload** types wrapped in an Exchange):

```typescript
interface Source<T> { uri: string; lifestyle: Lifecycle; start(ctx): AsyncIterable<ExchangeInput<T>>; resume?(ctx, cursor) }
interface Target<T> { uri: string; open(ctx): Promise<void>; write(ex: Exchange<T>, ctx): Promise<void>; close(ctx): Promise<void>; checkpoint?(ctx): Promise<number | undefined> }
interface Tool<I, O> { name: string; version: string; description: string; invoke(ex: Exchange<I>, ctx): Promise<Exchange<O>>; cacheable?; idempotent? }
```

### `contexts.ts`

Three-level chain. Each context holds a backref to its parent — never a copy. Do not spread or clone contexts.

- `GlobalContext` — mt.json config, store root, logger
- `RunContext` — runId, pipeline ref, extends GlobalContext
- `ToolContext` / `SourceContext` / `TargetContext` — step-level, extends RunContext

### `config.ts` — `loadGlobalContext(projectRoot)`

The only `GlobalContext` builder: `mt.json` merged over `DEFAULT_MT_CONFIG`, top-level `uris` copied to
`settings.uris`, and `secrets.envFile` (default `.env`) read into `env`. Missing `mt.json` yields defaults;
a malformed one throws naming the file path. `env` never overrides a key already set in `process.env` and never
writes back into it. `mt run`, `mt resume` and the admin start route all call it — no caller hand-rolls a context.

`imports?: string[]` pulls in extra config files (e.g. a gitignored `mt.local.json` with the remote ollama
URL / model): each file is deep-merged over `mt.json` in order (objects key by key, arrays and scalars
replaced, later wins, so local overrides committed). Paths resolve relative to the importing file, nested
imports work (cycles are skipped), a missing file is skipped, a malformed one throws naming it. The key is
dropped from the result. `readMtConfig` (async) and `readMtConfigSync` (module-load-time readers such as
`pickLlmTool`) both apply it, so `loadGlobalContext` and the picker see the same merged settings. `.env`
(`secrets.envFile`) cannot do this job: it only reaches `ctx.env` (URL/model at call time), not the picker's
`MT_LLM_TOOL` / `MT_LLM_MODEL`, which are read from `process.env` when the pipeline module loads.

`scripts?: LifecycleScripts` (`Partial<Record<'install' | 'start' | 'end' | 'stop' | 'exit' | 'resume' | 'error', string>>`) declares lifecycle
hook pipelines: paths to pipeline module files (relative to the project root) run by the CLI —
`mt install` runs `scripts.install`; `mt run` runs `scripts.start` before and `scripts.end` after the run, plus `scripts.error` on failure, `scripts.stop` on SIGINT pause, and `scripts.exit` before process exit; `mt resume` runs `scripts.resume` before resuming;
main pipeline. The raw config (incl. `scripts`) is read with `readMtConfig(projectRoot)` — no merging
over defaults, missing file yields `{}`.

### `tool-cli.ts` — `runToolCli(tool, options?)`

The UC011 adapter: a published tool becomes a standalone CLI without the CLI package. `runToolCli`
reads one JSON exchange on stdin (same contract `mt tool` accepts — `{ id?, item, items?, meta?, variables? }`,
normalized by `toExchange`), builds a minimal `RunContext`/`ToolContext` over `loadGlobalContext(projectRoot)`
with a `tool-<uuid>` run id and a `standalone` checkpoint id, calls `tool.invoke` and writes the
**persisted** envelope (`toPersisted`, so `meta` and ephemeral variables are dropped) as one stdout
JSON line. Diagnostics and log lines go to stderr; nothing else is written to stdout.

```ts
#!/usr/bin/env node
import { runToolCli } from '@mt/core'
import { myTool } from './tool.js'
process.exitCode = await runToolCli(myTool)
```

- Returns the exit code (`0` ok, `1` bad/empty stdin, bad JSON, project-context failure, or a failed
  invoke) — it never calls `process.exit`, so a bin script sets `process.exitCode`.
- `options` injects every seam: `input` (stdin text; default fd 0, with a TTY usage hint),
  `projectRoot` (default `process.cwd()`), `stdout`/`stderr` line sinks (default the process streams).
- A TTY stdin gets the usage hint instead of hanging; an empty payload is an error, like `mt tool`.

Example bin: `samples/sample1-tutorial/tools/markdown-stats-cli.ts`
(`echo '{"item":"# T\\n\\nHi."}' | tsx tools/markdown-stats-cli.ts`).

### `sync/` — project sync primitives (T203)

The sync engine is in `@mt/core` so both the CLI (`mt remote sync`) and the webui routes use one
implementation with no cross-package imports:

| File | Contents |
|---|---|
| `sync/manifest.ts` | `SyncManifestEntry { path, size, sha256, mtime }`, `buildManifest(root, opts)`, `hashFile`, `createSyncHashCache` (size+mtime keyed, per-run only) |
| `sync/scope.ts` | dependency-free glob matcher, hard exclusions, `collectSyncScope`, `collectOutputScope`, `projectIdFor`, `resolveProjectId`, caps |
| `sync/diff.ts` | `diffManifests(source, target)` → `{ added, changed, removed, removedEntries, unchanged }`, SHA-256 only |
| `sync/apply.ts` | `writeSyncFile` (atomic), `deleteSyncFile`, `pruneSyncFiles`, `readSyncFile`, `resolveSyncPath`; rejects traversal, absolute paths, symlinks and protected files |

Defaults and safety rules:

- Source scope = `pipelines/**`, `mt.json`, transitive relative imports of pipeline modules
  (best effort, `.js`→`.ts` resolution included), and relative `jsonl://` / `md://` inputs declared by
  `.from(...)`. A user `remote.sync.include` list replaces that derivation; `exclude` is added on top.
- Always excluded (and enforced server-side): `.mt/`, `node_modules/`, `.git/`, `dist/`, `.env*`,
  `vault.json`, `*.vault.json`, `*.kdbx`, `*.secrets.json`, `*.key`, `*.pem`.
  `.mt/runs/<id>/**` is allowed only for explicit output/pull manifests (`allowRunState`).
- `projectId` defaults to `<slug-of-project-dir>-<first-8-of-sha256(abs-root)>`; `mt.json ->
  remote.projectId` overrides it. `resolveProjectId` rejects path separators/`..`.
- Transfer caps: per file 20 MB (`remote.sync.maxFileBytes`), per request 64 MB, per mirrored project
  500 MB. Every write is temp-then-rename; a crash leaves the previous file intact.
- `syncVersion` is `1` (`SYNC_PROTOCOL_VERSION`); the CLI refuses a remote `major.minor` mismatch.
