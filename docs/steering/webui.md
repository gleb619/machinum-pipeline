# @mt/webui

← [Architecture](../guiding/architecture.md)

Path: `packages/webui/`

Admin server (h3 handlers; Nitro file-routing for dev, plain h3 + `node:http` for `mt serve` / the Bun binary). Serves the Vue frontend, REST API for run management, and SSE event stream from `events.jsonl`. Uses SQLite as an indicator/metadata store (v1 — not the source of truth; `.mt/` files remain canonical).

## API Routes

```text
packages/webui/server/routes/api/
├── health.ts                         # GET /api/health
├── agent/
│   └── sessions/
│       ├── index.ts                  # POST /api/agent/sessions — start an agent session
│       └── [id]/
│           ├── prompt.ts             # POST /api/agent/sessions/:id/prompt — one turn
│           ├── events.ts             # GET /api/agent/sessions/:id/events — SSE of AgentEvent
│           └── abort.ts              # POST /api/agent/sessions/:id/abort
├── info.ts                           # GET /api/info — `mt info` document (secrets masked)
├── install.ts                        # POST /api/install — run mt.json scripts.install
├── projects.ts                       # GET /api/projects — sibling projects for the selector
├── pipelines.ts                      # GET /api/pipelines — list discovered pipelines
├── pipelines/
│   ├── explain.ts                    # GET /api/pipelines/explain?declared= — mt explain JSON
│   ├── graph.ts                      # GET /api/pipelines/graph?declared= — UI graph of one pipeline
│   └── source.ts                     # GET /api/pipelines/source?declared= — pipeline source text
├── ui/
│   └── settings.ts                   # GET/PUT /api/ui/settings — durable shell layout preferences
├── ingest/
│   └── register.ts                   # POST/DELETE /api/ingest/register — cross-process hs:// forwarding
├── workers/
│   ├── index.ts                      # GET /api/workers — list; POST /api/workers — register
│   └── [id]/
│       ├── signals.ts                # GET /api/workers/:id/signals — SSE / long-poll signals
│       └── heartbeat.ts              # POST /api/workers/:id/heartbeat
├── runs/
│   ├── index.ts                      # GET /api/runs — list all runs
│   ├── start.ts                      # POST /api/runs/start — local, projectId mirror, worker or tags routing
│   ├── [id].ts                       # GET /api/runs/:id — run metadata (state.json)
│   └── [id]/
│       ├── items.ts                  # GET /api/runs/:id/items — paginated envelope list
│       ├── events.ts                 # GET SSE stream / POST NDJSON worker event ingest
│       ├── artifacts.ts              # GET /api/runs/:id/artifacts — T203 output manifest
│       ├── inspect.ts                # GET /api/runs/:id/inspect — mt inspect as JSON
│       ├── pause.ts                  # POST /api/runs/:id/pause — 404 unless the Runner is live here
│       └── resume.ts                 # POST /api/runs/:id/resume — same registry lookup
└── sync/
    ├── manifest.ts                   # GET /api/sync/manifest?projectId&scope&runId
    └── files.ts                      # GET/PUT /api/sync/files (length-prefixed frames)
```

## Agent API (T394)

`/api/agent/*` bridges the browser to an `AgentRuntime` (contract:
[plans/pi-agent-integration.md](../plans/pi-agent-integration.md)). Off by default: every route answers
403 unless `MT_AGENT_WEB=1`. Sessions live in memory (`server/utils/agent-sessions.ts`), are disposed on
idle (`MT_AGENT_IDLE_MS`, 10 min default) or `startBackend` close, and a prompt while one is running is a 409.

- `POST /api/agent/sessions` `{ cwd?, mode?: assist|book, model?, vaultName? }` → `{ id, mode, status }`.
- `POST /api/agent/sessions/:id/prompt` `{ text }` → session view; the turn runs in the background.
- `GET /api/agent/sessions/:id/events` — SSE of `AgentEvent` (`id:`, `event:`, `data:`), `Last-Event-ID` /
  `?lastEventId=` replay, `event: end` after `agent_end`, `: heartbeat` every 25 s (`MT_AGENT_SSE_HEARTBEAT_MS`).
- `POST /api/agent/sessions/:id/abort` — the stream then gets `agent_end` with `error: "aborted"`.

`setAgentRuntimeFactory()` injects a fake in tests; the default lazily calls `@mt/core`'s
`createAgentRuntime` (T391) and answers 503 while that export is missing.

## Project selection and run actions

`GET /api/projects` lists sibling projects with an `mt.json`; the UI path carries the optional id
(`/mt/p/<id>/#/pipelines`), mirrored as `x-mt-project`. Unknown/invalid ids keep the base root.
`GET /api/runs/:id/inspect` mirrors `mt inspect` (state, checkpoint tree, log tail, dead letters);
when the run was started with `stopAfter`, it also returns `debug: DebugSnapshot | null`
(`{ runId, pipelineId, stepIndex, exchange: { id, item, meta, variables }, at }`) so the UI can show
the exchange that left the selected step. `POST /api/install` runs `mt.json -> scripts.install`
(missing = 400, concurrent = 409).

`POST /api/runs/start` accepts the graph run sheet payload:

- `stopAfter?: { stepIndex: number }` — replay-to-step: the Runner pauses after that 1-based engine
  step (state `paused`, resumable) and writes `.mt/runs/<id>/debug.json`.
- `args?: Record<string, string>` — tool input values; validated as a flat string map (400 otherwise).
- `input?: unknown` — JSON override for the first root exchange (`{ item?, meta?, variables? }`;
  a scalar/unknown shape means `{ item }`). Both seed the first fresh root-source envelope only,
  never a resume or a fork/subflow child.

## UI settings

`GET /api/ui/settings` → `{ ui }` reads `mt.json -> settings.ui` through `readMtConfig`, so
`imports` are merged. `PUT /api/ui/settings` takes `{ ui }`, validates the same field rules as the
client schema (`components/lib/ui-settings.ts`: `mode`, clamped `split`, `sidebar.collapsed`,
`sidebar.panel`, free-form `editor`, free-form `policies`) and deep-merges **only the supplied
fields** into the base `mt.json` with `atomicWriteFile`. `policies` stores flow run-policy overrides
as `{ global?: Policy, nodes: { [nodeId]: Policy } }` (`retry`, `onError`, `concurrency`); the graph
details panel writes per-node entries and Settings writes `global`. Imported files are never written. A missing `mt.json` is
created; malformed input is 400; a malformed existing file stays untouched (500).

The browser keeps `localStorage['mt-ui-settings']` as an immediate override. Precedence is
local > server > built-in `UI_DEFAULTS`; the store writes local first and debounces the PUT by
300 ms. Old keys `mt-sidebar`, `mt-split`, `mt-graph-visible` migrate once and are removed.

## Pipeline graph & source (T268)

`GET /api/pipelines` returns `{ path, declared }[]` from `discoverPipelines()` in `@mt/core`, so
`mt.json -> imports` are merged by `readMtConfig`. A malformed config surfaces as an error (500),
not an empty list; declared files that do not exist are skipped.

Two read-only routes feed the UI pipeline viewer. Both take one query parameter, `declared` — the
`mt.json -> pipelines` entry naming the pipeline — and both answer only for paths listed there.

- `GET /api/pipelines/graph?declared=pipelines/books.ts` →
  `{ declared, pipelines: [{ name, nodes: [{ id, kind, name, step }], edges: [{ source, target }] }] }`.
  `kind` is one of `source | tool | flatMap | tap | subflow | fork | target`; `step` keeps the raw
  engine type (`batch` → `subflow`, `split` → `flatMap`, `filter` → `tool`). Node ids are
  `<pipelineId>#<1-based step>`. v1 graphs the first declared pipeline only and draws linear edges;
  the array shape leaves room for a selector. Built by `buildPipelineGraph()` in `@mt/core` from the
  same explanation `mt explain` uses, so the module is imported (its top-level code runs) but
  nothing executes — no Runner, no source/tool/target, no run directory.
- `GET /api/pipelines/source?declared=…` → `{ declared, path, text }`. Raw file text, no import, no
  execution; never cached, so the editor sees the current bytes.
- `GET /api/pipelines/explain?declared=…` → `{ declared, explanation }`. The pure
  `buildExplanation()` model behind `mt explain --json` (runnable, per-pipeline steps with
  descriptions/cardinality/retry/onError/warnings). Same declared-path whitelist and error table;
  the module is imported with an mtime cache-bust so an edited file explains its new steps. No
  Runner and no run directory.

`declared` is matched on *resolved* paths, so `pipelines/books.ts`, `./pipelines/books.ts` and the
absolute path `GET /api/pipelines` returns all resolve to the same declaration; the response echoes
the canonical `mt.json` spelling. A file that is readable but not declared is unreachable — the
route never serves an arbitrary path.

Graphs are cached in process keyed by project root + `declared`, invalidated by the pipeline file's
mtime/size or `mt.json`'s mtime; simultaneous requests share one build. Nitro dev and `mt serve` hold
separate caches, so an edit in a different process is picked up only after the file changes on disk.

| Status | Body | When |
|---|---|---|
| 200 | `{ declared, … }` | declared pipeline resolved (graph) or read (source) |
| 400 | `{ error: "declared is required" }` | missing/blank query parameter |
| 400 | `{ error: "Path outside project" }` | path escapes the served project root |
| 404 | `{ error: "Pipeline not declared: <x>" }` | `mt.json` does not list that path |
| 404 | `{ error: "Pipeline not found: <x>" }` | declared, but the file is gone |
| 500 | `{ error: "<message>" }` | invalid `mt.json`, or the module threw while loading |

## Project info (`/api/info`)

`GET /api/info` is the browser-safe counterpart of `mt info`: project name/root/config path and
declared imports, the effective config (`readMtConfig` + built-in defaults) with every
credential-looking key masked (`apiKey`, `token`, `password`, …; `secrets.envFile` stays readable),
`.mt` root/existence/total bytes/top-level entries, a run summary plus the ten most recent
`.mt/runs/*/state.json` records, secrets paths/presence (never contents) and the Node runtime. A
malformed `mt.json` is a 500; unreadable run state is skipped with a warning.

## SSE Events (`events.ts`)

Tails `.mt/runs/<runId>/events.jsonl` using file watching. Sends each appended JSON line as an SSE `data:` message with an `id:` byte offset. A reconnecting client sends `Last-Event-ID`; the route starts reading at that byte offset, so events are not replayed or duplicated. `?projectId=` resolves the run under the T203 mirror root instead of the serve root.

With `?stream=true` the response stays open and polls every 500 ms (so a run started in another process still streams). After a `done` or `failed` event is sent — including one found in the initial replay — the route writes `event: end\ndata: {}\n\n`, clears the poll timer and ends the response; a `paused` event does not close it. A vanished events file (`ENOENT`) or a closed client also stops the poll.

## Worker mode (T205)

`server/utils/worker-registry.ts` holds online workers in memory plus an atomic
`.mt/workers/<id>.json` record (`name`, `tags`, `lastSeen`, `status`, routed `runs`). A heartbeat older
than 60 s (`MT_WORKER_TTL_MS` override) marks the worker `lost`; its active runs are written to `paused`
(never `failed`) with a `paused` event, so they stay resumable. Listing hydrates from disk after a
server restart.

- `GET /api/workers` — list. `POST /api/workers` `{ name, tags, mtVersion, capabilities }` — register.
- `GET /api/workers/:id/signals` — SSE (`id:`, `event:`, `data:` JSON), `Last-Event-ID` replay from a
  200-signal ring, a `: heartbeat` comment every 25 s (`MT_WORKER_SIGNAL_HEARTBEAT_MS` override), and a
  `?wait=25` JSON long-poll fallback (`{ signals, lastEventId }`).
- `POST /api/workers/:id/heartbeat` — refresh `lastSeen`.
- `POST /api/runs/:id/events` — raw NDJSON batch from a worker child, validated before append into the
  main `.mt/runs/<id>/events.jsonl`; the last lifecycle event updates `state.json` (`started` → running,
  `done`/`failed`/`paused` terminal) so the existing SSE, `mt ls runs`, `mt inspect`, webui and TUI read
  the same files. A lost-worker `paused` state is not overwritten by a late `running` event.

`POST /api/runs/start` accepts `worker` (one id) or `tags` (first online worker carrying every tag).
It mints the run id, creates the main-side run record, attaches the run to the worker, then sends the
`run` signal; no local Runner is registered. A missing/offline worker is `409`. All worker routes sit
behind the normal serve bearer token.

The worker pulls the main project with the existing sync client using `scope=project`
(`GET /api/sync/manifest|files`); that scope reads the serve root's T203 source scope and is read-only.

## SQLite (`server/plugins/sqlite.ts`, `server/utils/sqlite.ts`)

- `sqlitePlugin` — initializes DB on server start, creates tables if missing
- `initSqlite()` / `getDb()` / `closeSqlite()` — singleton DB access
- v1: only stores run index for quick listing (canonical data is in `.mt/` files)

## Standalone runtime (`server/standalone.ts`)

`createBackendApp()` mounts the same route handlers as Nitro on a plain h3 router, with the optional bearer
middleware first; `startBackend({port,host,uiDir,ui,token,projectRoot})` resolves the token, enforces the bind guard, then
acquires a shared listener from `@mt/core`'s registry (`acquireListener`), mounts the h3 app as the
listener's `'*'` fallback, and returns `{url,port,close}`. The same listener is reused by `hs://`
sources on that `host:port`, so a pipeline ingest endpoint and the admin UI answer on one port.
Static UI: `uiDir` (vite `dist`) or the embedded map `globalThis.__MT_UI__` (URL path -> embedded file, generated by
`packages/mt/scripts/build-bin.ts`), with SPA fallback to `index.html`; `/api/*` misses return 404. Built with
`tsc -p tsconfig.build.json` -> `dist/standalone.js`, exported as `@mt/webui/standalone`. Route handlers stay the
single source: adding a route file means also registering it in `createBackendApp()`. The router
matches exact paths, so the longer `/api/pipelines/graph` and `/api/pipelines/source` prefixes are
registered next to the shorter `/api/pipelines` list route (`use()` on the shorter one would otherwise
shadow them).

### Auth (T202)

`startBackend()` resolves one bearer token, highest priority first:

1. explicit `startBackend({ token })` (the CLI resolves `--token-ref` first);
2. `MT_SERVE_TOKEN` (plaintext or a secret ref);
3. `mt.json -> serve.tokenRef` (a ref only: `env:NAME`, `vlt:NAME`, `keepass:TITLE`, `embed:NAME`).

When a token is configured, every `/api/*` request except `GET /api/health` needs
`Authorization: Bearer <token>`; a miss returns `401` with `{ "error": "Unauthorized" }` and
`WWW-Authenticate: Bearer`. Static UI GETs stay open. `GET /api/health` is intentionally open but
returns the minimal shape (`{ "status": "ok" }`) until the caller authenticates; with a valid bearer
token (or when no token is configured) it returns
`{ status, version, capabilities: { chrome, docker, playwright, ollama }, syncVersion: 1 }`.
Capability probes are cached 60 s, use a 2 s timeout and never throw. Comparison hashes both sides
with SHA-256 and uses `timingSafeEqual`, so different token lengths take the same path and nothing
leaks. The token is never logged.

No token + loopback host = open (back-compat). No token + non-loopback `--host` = startup error from
`assertSafeServeBind()` with an `MT_SERVE_TOKEN` / `--token-ref` fix hint; it refuses before listening.
The loopback/bind guard is **copied** from the router into `server/utils/serve-auth.ts` — `webui` must
not import `@mt/router` for it. `resolveServeTokenRef()` is re-exported for the CLI.

Nitro dev uses `server/middleware/serve-auth.ts` for the same token check (no bind guard: Nitro owns
the listener). TLS terminates outside `mt`: use an SSH tunnel (`ssh -L 7777:127.0.0.1:7777 host`) or a
reverse proxy. The embedded router routes share the same `/api/*` guard whenever `MT_SERVE_TOKEN` is set.

Client token input is not wired into the Vue UI, TUI or Chrome extension yet (out of scope for T202):
auth-enabled deployments use `curl` / the CLI or a wrapper that adds the header.

### Cross-process ingest forwarding

`POST /api/ingest/register {path, runId, targetUrl}` mounts `path` on the serve listener and forwards
requests to `targetUrl` (loopback-only, `http:`). A spawned `hs://` source with `MT_INGEST_PARENT`
uses it instead of binding the declared port: it binds an ephemeral loopback port, registers, and
deregisters with `DELETE /api/ingest/register {path}` on teardown. The h3 app never becomes an open
proxy: non-loopback targets are rejected, and `/api/*` paths are reserved. Forwarding state lives in
`server/utils/ingest-forwarder.ts` and is cleared by `startBackend`'s `close()`.

### Project sync API (T203)

Mirror root: `<serveRoot>/.mt/remote/<projectId>/`, sandboxed with `resolveInsideRoot` plus a
symlink-component walk. `projectId` comes from the client (`mt.json -> remote.projectId` or the
computed `<slug>-<root-hash8>`); invalid ids, absolute paths and `..` are `400`.

- `GET /api/sync/manifest?projectId=&scope=sources|outputs&runId=` returns
  `[{ path, size, sha256, mtime }]`. `sources` lists the mirror; `outputs` adds
  `.mt/runs/<runId>/**` plus relative pipeline `.to(...)` targets.
- `GET /api/sync/files?projectId=&path=&scope=&runId=` streams one file (octet-stream,
  `X-Mt-Sync-Sha256`). `path` must be a safe relative POSIX path; protected paths are rejected.
- `PUT /api/sync/files?projectId=` accepts a stream of frames:
  `uint32be headerLength | JSON header | body`. Header = `{ path, op?: "write"|"delete", size, sha256? }`.
  Writes are atomic; checksums are verified; delete is used by `--prune`.
  Caps: per-file `remote.sync.maxFileBytes` (20 MB default), 64 MB per request, 500 MB per mirror.
- `.env*`, vault/KeePass/embed files, `.git/`, `node_modules/` and `.mt/` (except output-scope
  `.mt/runs/<id>/` reads) are rejected server-side, even if a client asks for them.

`createBackendApp`/`startBackend` accept `projectRoot` (defaults to `MT_PROJECT_ROOT` or cwd); tests and
embedded servers use it to isolate mirrors and SQLite state.

### Embedded router (T197)

`createBackendApp()` mounts `createRouterApp()` from `@mt/router` (T197), so `mt serve` answers the admin API/UI
**and** the router API on one port: `/api/chat/completions`, `/api/translate*`, `/api/pool`, `/api/models`,
`/api/dashboard`, `/api/logs`. Router is on by default; `--no-router` opts out. `/api/health` belongs to the webui
(the router's health+vault info lives at `/api/pool` when embedded). Router token and rate-limit middleware stay
scoped to the mounted router routes; the admin API never requires `MT_ROUTER_TOKEN`. Allowed import direction:
`webui → router` only — the router itself still imports no `@mt/*` (`layers.arch.test.ts` pins it).

SQLite driver (`utils/sqlite.ts`): `bun:sqlite` under Bun (built in, embedded in the binary), `better-sqlite3`
(native addon, optional dependency of `mt`) under Node. Both are used through a minimal `Database` interface
(`exec`/`prepare().run`/`close`).

## Runner Registry (`server/utils/runner-registry.ts`)

In-process registry mapping `runId → Runner` for runs started via the API. Methods: `registerRunner`, `getRunner`, `removeRunner`.

Used by `/api/runs/:id/pause` and `/api/runs/:id/resume` to reach the live Runner object.

`POST /api/runs/start` (`start.ts`) is the only writer: it registers the Runner right after `runner.start()` (which mints
the runId before its first await) and calls `removeRunner` when the run settles, done or failed. A run started some
other way — `mt run`, `mt resume`, another backend process — is never in this registry, so pause/resume answers 404;
that 404 means "not live in this process", not "run does not exist" (run metadata stays readable via `GET /api/runs/:id`).

## Project context

`start.ts` builds its `GlobalContext` with `@mt/core`'s `loadGlobalContext(projectRoot)` — the same loader `mt run`
and `mt resume` use. `mt.json` (project name, `defaults`, `settings`, top-level `uris` aliases) and
`secrets.envFile` therefore apply to admin-UI runs exactly as they do to CLI runs; the route must not hand-roll a
context.

With `projectId`, the root is the sandboxed sync mirror `<serveRoot>/.mt/remote/<projectId>/` and the
`pipeline` body field is resolved inside it; traversal or outside-root paths are `400`. One active run
is allowed per project id (`409` on a duplicate); the slot is released when the run settles. This is
the server half of T204: the CLI pushes with the sync API, starts by `projectId`, streams SSE with
`Last-Event-ID` reconnect, and pulls `/api/runs/:id/artifacts` (output scope + `.mt/runs/<id>/`).

## Frontend Integration

The Vue 3 components package (`@mt/components`, `vite build` -> `dist/`) is served by the standalone runtime (see above): from disk (`mt` npm package `dist/ui`) or embedded in the Bun binary. In dev, Vite proxy handles UI requests. The UI talks to the embedded router same-origin (cost/pool/logs panels); there is no separate router UI to link out to (T197).

## Key Files

```text
packages/webui/
├── nitro.config.ts       # Nitro config (dev only: `pnpm dev`, `build:nitro`)
├── tsconfig.build.json   # builds server/standalone.ts -> dist/
├── vitest.config.ts
├── server/
│   ├── standalone.ts     # createBackendApp / startBackend (h3 app on a shared listener)
│   ├── middleware/       # Nitro dev: router mount + bearer guard
│   ├── plugins/          # Nitro dev: router runtime + SQLite
│   ├── routes/api/…      # handlers listed above
│   └── utils/            # auth, ingest, sqlite, runner/worker registries
└── tests/                # API, arch, standalone, router-embed and fixture suites
```

## Important Constraints

- The backend reads `.mt/` files for canonical data — never writes them (only the Runner does)
- SQLite is a queryable index, not the source of truth
- `runner-registry` only holds Runners for the current process lifetime — cross-process runs need file-based coordination

## Running

`pnpm dev --filter=@mt/webui` (Nitro hot reload), `pnpm build --filter=@mt/webui` (tsc ->
`dist/standalone.js`), or `mt serve [--detach]` from the single-file binary.
