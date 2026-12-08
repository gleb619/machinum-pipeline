# Architecture — High-Level Overview

> **Scope:** Vision, data flow, module map, and pointers to deep detail.
> **Status:** Draft v1 · **Full spec:** `docs/tdd.md` · **Module detail:** `docs/steering/*.md`

← [Steering Index](#7-details-index) · [Back to docs/steering/](../steering/)

---

## 1. Vision & Goals

**MT** (`machinum-pipeline`, package `@mt/core`) is a TypeScript ETL engine for long-form text (primarily books). It runs as a dev dependency in a consumer project: the user writes real `.ts` pipeline modules using a thin DSL, declares metadata in `mt.json`, and executes via the `mt` CLI. The engine produces artifacts (`jsonl`, `md`, `pdf`, `epub`) and persists all run state under `.mt/`.

Primary goals:

- **Pluggable** — Sources, Tools, Targets are interfaces; tools always run in-process via `tool.invoke()`.
- **Resumable** — Per-Run state machine with checkpoint tree; crash recovery to the last completed step.
- **Parallel by design** — Fork-join over Chapters/Paragraphs/Lines; batching and windowing built in.
- **Hybrid runtime** — CLI (foreground or detached) or h3-based admin server (`webui`, also inside the single-file binary).
- **Git-aware (opt-in)** — Source/Target wrap worktree creation/removal so processing never touches master.
- **Observable** — File-based event log (`events.jsonl`) is the source of truth; the webui tails it and streams via SSE.

Non-goals (v1): a general distributed scheduler (T205 `mt worker` is a single dial-out pull worker per project), hot-reloading while a Run is in flight, built-in scheduling daemon (folder reserved in `.mt/schedules/`).

For full product overview (what it is / is not, core concepts, services), see [`docs/steering/product.md`](../steering/product.md).

---

## 2. Data Flow

```text
Source (URI) → [Tool → Tool → …] → Target (URI)
```

All data travels in **Exchanges** (Camel-style: payload + identity + qualified variables; `Envelope`
is a deprecated alias). Tool/Source/Target `I`/`O` are the *payload* types inside the Exchange:

```typescript
type Qualifier = 'new' | 'old' | 'copy' | 'alt';
interface Variable<U = unknown> { id: string; name: string; qualifier: Qualifier; value: U; timestamp: string; ephemeral: boolean }
interface Exchange<T = unknown> {
  id: string;
  items?: T[];   // batch channel — never implicit; the payload itself is the `item` variable (itemOf/withItem)
  meta: { chapterId?: string; paragraphId?: string; lineId?: string; [k: string]: unknown };  // identity only
  variables: Variable[];                                                                     // tool-computed data
}
```

A Tool receives `Exchange<I>` and returns `Exchange<O>` derived from it (`withItem`, `pushVariable`, ...)
so `id`, `meta` and `variables` propagate. Variables are the side-channel between tools (llm config,
token counts, glossary, `mdOutputs` write intents); non-`ephemeral` variables take part in cache keys.

**Persistence contract:** `meta` is in-flight only and is never written to persisted exchange state
(dead-letter, `jsonl://` target; checkpoints/events carry no exchange payload); `variables` are persisted
(non-ephemeral only; ephemeral are in-flight too). Resume replays from the Source cursor, so `meta` is
re-derived by the Source. See `toPersisted` in [`steering/core.md`](../steering/core.md).

Cardinality changes only via DSL ops (`.flatMap()`, the batch subflow `.subflow('batch://?size=N', pipe)`).

Data descends a **Structure Ladder** from whole documents to their smallest units (`jsonl://` → `md://` → `chunks://` ─┬→ `paragraphs://` → `lines://` → `words://` / └→ `tokens://`) — see [steering/waypoint.md](../steering/waypoint/wp-index.md#structure-ladder).

A pipeline is a real TypeScript module — `import`, `console.log`, conditionals all work. The DSL (`definePipeline`) and the process factory (`defineProcess` — plain for setup, `defineProcess([...])` for a sync-by-default process with `.parallel(true)`) are only the orchestration grammar; `mt run <file>` runs the default pipeline/process, or an implicit process of all exported pipelines.
`mt explain <file>` loads the same runnable and prints the declared dataflow, effective policy, nested
scopes and runtime artifact paths **without** constructing a Runner or writing `.mt` state. The module
is still imported (top-level code runs), but no `GlobalContext`/`.env`/vault is loaded and no
source, tool, target or hook is started.

---

## 3. Core Abstractions (Summary)

| Concept | Shape / Role | Deep spec |
|---|---|---|
| **Domain** | `Book` → `Chapter` → `Chunk` → `Paragraph` → `ParagraphLine` → `LineWord` (plus the chapter-direct `ChapterLine` / `ChapterLineWord` path; plain interfaces, `chapterTree()` adds the mutable fluent view) | [`core.md`](../steering/core.md) |
| **Source** | `start()` / `resume()`; lifestyle `long-lived` or `resumable` | [`core.md`](../steering/core.md), [`waypoint.md`](../steering/waypoint.md) |
| **Tool** | `invoke(ex, ctx) → Promise<Exchange<O>>` (always in-process) | [`core.md`](../steering/core.md), [`tools.md`](../steering/tools.md) |
| **Target** | `open()` → `write()` → `close()`; URI-addressed | [`core.md`](../steering/core.md), [`waypoint.md`](../steering/waypoint.md) |
| **Exchange** | `{ id, item, items?, meta, variables }` — `item` mirrors the `item` variable (payload history via `old`); single or batch; `Envelope` = deprecated alias | [`core.md`](../steering/core.md) |
| **Context chain** | `GlobalContext → RunContext → ToolContext/SourceContext/TargetContext` (backrefs, never copies) | [`core.md`](../steering/core.md) |
| **Pipeline DSL** | `defineProcess()` factory + `.from()` `.use()` `.useAll()` `.tap()` `.flatMap()` `.fork()` `.subflow()` `.to()` | [`core.md`](../steering/core/dsl.md#dslts--pipelinebuilder) |
| **Run state** | `pending → running → done/failed`; pause is `running → paused → resumed → running`. `checkpoint` is allowed but not entered by the current Runner | [`core.md`](../steering/core.md) |
| **Checkpoint tree** | Persisted depth-first replay graph; resume skips `done` nodes | [`core.md`](../steering/core.md) |

---

## 4. Module Map

| Package | Role | Steering file |
|---|---|---|
| `@mt/core` | Types, DSL, URI registry, Runner engine, built-in Sources/Targets | [`core.md`](../steering/core.md) |
| `@mt/cli` | `mt` binary; loads pipelines via `tsx`/`jiti` (no consumer build step) | [`cli.md`](../steering/cli.md) |
| `mt` | Publishable umbrella (`import … from 'mt'`, `mt/tools`, `mt/waypoint`) + single-file Bun binary | [`structure.md`](../steering/structure.md) |
| `@mt/tools` | Chapter processing tools (validator, splitter, translator, schema-doc, …) | [`tools.md`](../steering/tools.md) |
| `@mt/waypoint` | Source/Target implementations; URI scheme registrations (side-effect import) | [`waypoint.md`](../steering/waypoint.md) |
| `@mt/webui` | h3 admin API + SSE event stream + SQLite indicator; serves the admin UI (Nitro in dev only) | [`webui.md`](../steering/webui.md) |
| `@mt/components` | Vue 3 + Tailwind admin UI (bundled into webui) | [`structure.md`](../steering/structure.md) |
| `@mt/router` | Standalone Nuxt: keyless LLM gateway, API-only — OpenRouter proxy, upstream routing, key pool, cost tracking, mock mode; built into `mt serve` (T197) | [`router.md`](../steering/router.md) |
| `@mt/tui` | Terminal UI (skeleton) — HTTP-only client of `mt serve`; layout contract in [`layout.md`](../steering/layout.md) | [`structure.md`](../steering/structure.md) |
| `@mt/mcp` | MCP server over stdio; wraps core/cli — no HTTP | [`mcp.md`](../steering/mcp.md) |
| `chrome-extension` | MV3 — scrape chapters, auto-upload to web editors | [`extensions.md`](../steering/extensions.md) |
| `vscode-extension` | JSON schema for `mt.json`, DSL hover, "Run pipeline" code lens; planned: shared Vue UI in a webview | [`extensions.md`](../steering/extensions.md) |

Import layer rules:

- `cli/` → `core/` only (never reverse)
- `webui/`, `mcp/` call `core/` programmatically; `webui/` may import `router/` (T197)
- `components/` → `webui/` API only (no direct `core` import); `tui/` HTTP-only
- `router/` is standalone (no dependency on other `@mt/*` packages except shared config types)
- Extensions communicate via HTTP or MCP, never direct imports.

For full workspace layout, see [`structure.md`](../steering/structure.md).

---

## 5. Key Runtime Concepts (Summary)

- **Run lifecycle**: `pending → running → done | failed`; pause is `running → paused → resumed → running`, and resume re-runs a failed/paused run. `checkpoint` is a legal transition target but the current Runner never enters it. Every persisted state transition writes atomically to `.mt/runs/<runId>/state.json` (temp + rename), plus mid-run: every `runner.persist.every` target writes (default 50) and at each target-step boundary, throttled via a single in-flight persist + dirty flag. The persisted source cursor counts source items and is clamped to the items whose outputs all committed (`Target.checkpoint?()`, mapped through each output's source span), so a crash resume never skips items whose output has not reached durable storage. Incremental targets (JSONL, markdown, chapter-output, schema-doc, book, review, console, void) flush each envelope, fsync in `checkpoint()`, and on resume align their run-scoped staging file to the durable output count (`TargetContext.resumeWrites`) before appending, so committed output is neither lost nor duplicated. Targets that only publish on `close()` implement no checkpoint, leave the cursor at the pre-run position, and resume replays safely; process-local sinks (batch scope, entity buffers, ephemeral) deliberately omit checkpoint too.
- **Concurrency**: In-process only (`p-limit`-style limiter from URI/DSL/global); tools always run in-process via `tool.invoke()`; `.fork()` creates nested checkpoint subtrees; `.subflow()` is the lightweight in-process variant.
- **HTTP listeners**: `hs://` sources and `mt serve` share one refcounted `http.Server` per compatible `host:port` (`acquireListener` in `@mt/core`); route collision with admin `/api/*` is rejected, and a foreign process on the port still fails with a clear `EADDRINUSE` error.
- **Retry & error**: `RetryPolicy` (`fixed` | `linear` | `exp`); `ErrorPolicy` (`fail-run` | `skip-item` | `dead-letter`). Merge order: tool step > pipeline > global (`mt.json`). Dead-letter writes to `.mt/runs/<id>/dead-letter.jsonl`.
- **Caching**: When `cacheable === true`, output is memoised by content hash at `.mt/cache/<hash>.json`. Replay short-circuits the tool; cache is never required for correctness.
- **URI schemes** (registered by `@mt/waypoint` as side-effects): `jsonl://`, `md://`, `http://`/`hs://` (source), `http://`/`https://` (target), `chapter://`, `schema-doc://`, `git://`, `range://`, `void://`, `console://`, `events://`, `emit://`.

### Secrets & the Keyless Gateway

Endpoints and API keys live in a **vault** — a gitignored JSON file (`.mt/vault.json` in the project,
`~/.mt/vault.json` for the user, or one file via `MT_VAULT`). The core engine loads it and attaches it to
`GlobalContext.vault` as a non-enumerable property, so it never reaches checkpoints, meta or logs. Tools do
not read files: they resolve a vault ref (`vault://entry/model`, `@vault/entry/model`) against that
in-memory vault.

`apiKey`/`apiKeys[]` values are **never plaintext**: they must be secret refs, resolved at load time.
Load keeps a plaintext entry with one warning; using that entry fails, and writes reject it. Every error
names the entry, and there is no migration command:
`secrets:<name>` (encrypted AES-256-GCM store, pure `node:crypto`; the zero-config default), `vlt:<name>`
(vlt CLI) or `keepass:<title|uuid>` (KeePass `.kdbx`, pure JS/WASM). The vault file keeps the refs;
resolved values stay in memory. `mt vault add --api-key …` stores the key in the secrets store and writes
only the `secrets:<name>` ref.

The secrets store (format v3) is keyless by default: with no `MT_SECRETS_PASSWORD(_FILE)` a public built-in
master password is used (obfuscation only, one-time warning). The master password (scrypt) unlocks a
**keyring** of named 256-bit encryption keys (`kid`, active/retired); each secret is AES-256-GCM sealed
under its own `kid`. Keys rotate with `mt vault secrets-keyring …`, the master password changes with
`secrets-rekey`. See [vault.md](vault/backends.md#secret-backends).

The router is the inverse arrangement — a **gateway that holds the keys** so clients never need them:

```text
   pipeline (provider "router")                   any OpenAI client
                 |                                              |
                 |  no upstream key                             |  Authorization: Bearer $MT_ROUTER_TOKEN
                 v                                              v
   +--------------------------------------------------------------------------+
   | @mt/router — keyless OpenAI-compatible gateway                           |
   | keys: OPENROUTER_API_KEYS + vault entries                                |
   | routes by model prefix: <upstream>/<model>                               |
   +--------------------------------------------------------------------------+
         |                     |                        |
    openrouter/free        ollama/<model>           openai-compat/<model>
   (default upstream)      (vault/env entry)        (vault/env entry)
         |                     |                        |
         v                     v                        v
  openrouter.ai/api/v1  http://gpu-host:7869/v1    http://vllm:8000/v1
```

A client only names a model; the router resolves the upstream, attaches that upstream's key and forwards
the request. Prefix routing lets one endpoint serve OpenRouter's free pool, a remote GPU Ollama and any
other OpenAI-compatible server. Details: [steering/router.md](../steering/router.md), [vault.md](vault.md).

---

## 6. `.mt/` Runtime State (Summary)

```text
.mt/
├── runs/<runId>/
│   ├── state.json             # state machine snapshot + checkpoint tree (resume source of truth)
│   ├── context.json           # frozen run context
│   ├── events.jsonl           # append-only event log (SSE source); also published to in-process ctx.events subscribers (file first, then listeners)
│   ├── dead-letter.jsonl      # failed exchanges (when onError: 'dead-letter')
│   ├── logs/<stepId>.log
│   └── artifacts/             # intermediate outputs
├── cache/                     # tool memoisation
├── vault.json                 # gitignored vault: endpoints + secret REFS (secrets:/vlt:/keepass:), never plaintext keys
├── schedules/                 # reserved (post-MVP)
├── worktrees/                 # git worktree roots when used
├── remote/                    # project sync (T203); also server-side mirrors
├── workers/<workerId>.json    # main-side worker registry record (T205)
├── worker/<mainId>/           # worker-side project mirror (T205)
│   ├── <projectId>/           # server mirror: pushed source scope (sandboxed)
│   └── <projectId>.sync.json  # local last-synced SHA-256 map (conflict detection)
└── backend/
    ├── server.log
    └── mt.sqlite              # indicator/metadata only (v1)
```

`mt.json` (project root) holds project/book metadata, pipeline paths, secrets env file (`.env`), model defaults, and global retry/concurrency defaults. `imports: ["./mt.local.json"]` deep-merges gitignored local overrides
(remote LLM endpoint/model) over it; a missing file is skipped.

Project sync keeps the remote side in `<serveRoot>/.mt/remote/<projectId>/` and the client's
last-synced hash map next to it locally (`<project>/.mt/remote/<projectId>.sync.json`). The source
scope never contains `.env`, vault/KeePass/secrets files, `.git/`, `node_modules/` or `dist/`; pull
only writes target outputs and `.mt/runs/<runId>/`. The HTTP layer is the same for CLI↔server and
server↔server sync (`GET /api/sync/manifest`, `GET/PUT /api/sync/files`).

### Remote run (T204)

`mt run --remote` and `mt resume --remote` compose the sync API with the run API:

```text
local CLI                       remote mt serve
   | GET /api/health  -----------> version, syncVersion, capabilities
   | PUT /api/sync/files --------> .mt/remote/<projectId>/ (push)
   | POST /api/runs/start -------> mirror root, one active run per projectId
   | GET /api/runs/:id/events ---> SSE (Last-Event-ID byte offset on reconnect)
   | GET /api/sync/manifest ------> outputs + .mt/runs/<id>/ every 5 s + final
   | GET /api/runs/:id/artifacts -> same output manifest for API callers
   | POST /api/runs/:id/pause ---> first Ctrl+C; final pull; exit 0
   v
local .mt/runs/<id>/ mirror + target outputs
```

The remote `projectId` root is the sandboxed mirror `<serveRoot>/.mt/remote/<projectId>/`; all
pipeline paths, `loadGlobalContext`, target outputs and `.mt/runs` resolve there. A duplicate active
run for the same project is `409`. The CLI streams events into its local `DuplexLogger`, prints the
re-attach command, and mirrors the remote terminal state to its exit code. See
[remote-run.md](remote-run.md) for the operator guide and the upload-as-RCE trust warning.

The vault lives outside `mt.json`: `.mt/vault.json` (project scope) and `~/.mt/vault.json` (user scope);
project entries override user entries by name, and `MT_VAULT` pins a single file. Both are gitignored and
written atomically with mode 0600. The secrets store (v3: keyring + per-secret `kid`) is a separate
file outside any repo: `MT_SECRETS_PATH`, default `$MT_HOME|~/.mt/secrets.json`.

---

## 7. Details Index

Every topic below links to the steering file that holds the full specification, interface listings, code examples, and implementation notes.

| Topic | Steering file |
|---|---|
| Product overview, concepts, services, execution flows | [`product.md`](../steering/product.md) |
| Tech stack, Biome, TypeScript rules, naming, import layers | [`tech.md`](../steering/tech.md) |
| Workspace layout, package map, source trees, key rules | [`structure.md`](../steering/structure.md) |
| Core: types (`Exchange`, `Source`, `Tool`, `Target`), DSL, URI registry, Runner, checkpoint tree, state machine, retry, cache, store | [`core.md`](../steering/core.md) |
| CLI commands (`init`, `run`, `explain`, `resume`, `ls`, `inspect`, `serve`, `router`, `mcp`) | [`cli.md`](../steering/cli.md) |
| Tools catalogue (`validator`, `splitter`, `translator`, `schema-doc`, `md-formatter`, `openrouter-tool`) | [`tools.md`](../steering/tools.md) |
| URI schemes (`jsonl`, `md`, `http`, `chapter`, `schema-doc`, `git`, `range`, `void`) | [`waypoint.md`](../steering/waypoint.md) |
| Webui (Nuxt): routes, SSE, SQLite, runner registry, UI integration | [`webui.md`](../steering/webui.md) |
| TUI (skeleton): terminal skin of the admin UI, HTTP-only | [`tui.md`](../steering/tui.md), [`layout.md`](../steering/layout.md) |
| Router (standalone Nuxt): keyless gateway, upstream routing, vault-fed keys, pool, cost tracking, mock mode, logs | [`router.md`](../steering/router.md) |
| Vault: gitignored secret store, refs (`llm.use`), `mt vault` CLI | [`vault.md`](vault.md), [`router.md`](../steering/router.md) |
| MCP server (stdio): methods, handlers, test shape | [`mcp.md`](../steering/mcp.md) |
| Chrome extension (MV3) & VS Code extension (schema, hover, code lens) | [`extensions.md`](../steering/extensions.md) |

---

*This document is intentionally brief. Deep interface definitions, per-module architecture tests, build commands, and implementation plans live in the linked steering files and in `docs/tdd.md`, `docs/uc.md`, `docs/steering/tools.md`.*
