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
│       ├── index.ts                  # POST /api/agent/sessions — start one; GET — list (newest first)
│       └── [id]/
│           ├── prompt.ts             # POST /api/agent/sessions/:id/prompt — one turn
│           ├── events.ts             # GET /api/agent/sessions/:id/events — SSE of AgentEvent
│           └── abort.ts              # POST /api/agent/sessions/:id/abort
├── info.ts                           # GET /api/info — `mt info` document (secrets masked)
├── secrets.ts                        # GET /api/secrets — read-only vault inventory (T379)
├── install.ts                        # POST /api/install — run mt.json scripts.install
├── fs/
│   ├── tree.ts                       # GET /api/fs/tree?path= — depth-1 dir listing (T419 explorer)
│   └── file.ts                       # GET /api/fs/file?path= — read-only file body, capped
├── tools/
│   ├── index.ts                      # GET /api/tools — tool catalogue for the registry screen (T376)
│   └── run.ts                        # POST /api/tools/run — invoke one tool standalone (mt tool path)
├── filters/
│   └── index.ts                      # GET /api/filters — filter:// catalogue for the registry screen (T378)
├── projects.ts                       # GET /api/projects — sibling projects for the selector
├── pipelines.ts                      # GET /api/pipelines — list discovered pipelines
├── pipelines/
│   ├── explain.ts                    # GET /api/pipelines/explain?declared= — mt explain JSON
│   ├── graph.ts                      # GET /api/pipelines/graph?declared= — UI graph of one pipeline
│   └── source.ts                     # GET/PUT /api/pipelines/source?declared= — pipeline source text
├── ui/
│   └── settings.ts                   # GET/PUT /api/ui/settings — durable shell layout preferences
├── ingest/
│   └── register.ts                   # POST/DELETE /api/ingest/register — cross-process hs:// forwarding
├── live/
│   ├── events.ts                     # GET /api/live/events — multiplexed SSE run snapshots
│   └── poll.ts                       # GET /api/live/poll?since=&wait= — long-poll twin
├── waypoints.ts                      # GET /api/waypoints — URI-scheme registry (T377)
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
│       ├── resume.ts                 # POST /api/runs/:id/resume — same registry lookup
│       └── stop.ts                   # POST /api/runs/:id/stop — pause/checkpoint, never deletes run data
└── sync/
    ├── manifest.ts                   # GET /api/sync/manifest?projectId&scope&runId
    └── files.ts                      # GET/PUT /api/sync/files (length-prefixed frames)
```

## File explorer API (T419)

See [webui/fs-explorer.md](webui/fs-explorer.md): `GET /api/fs/tree` + `GET /api/fs/file` behind the sidebar
Explorer panel, path safety, secret deny-list, caps, `ui.sidebar.explorer` persistence.

## Agent API (T394)

`/api/agent/*` bridges the browser to an `AgentRuntime` (contract:
[plans/pi-agent-integration.md](../plans/pi-agent-integration.md)). **On by default**: routes answer 403 only when `MT_AGENT_WEB=0` (or `false`); `=1` stays accepted. Sessions live in memory (`server/utils/agent-sessions.ts`), are disposed on idle (`MT_AGENT_IDLE_MS`, 10 min default) or `startBackend` close, and a prompt while one is running is a 409.

- `GET /api/agent/sessions` → `AgentSessionView[]` newest first (chat drawer history).
- `POST /api/agent/sessions` `{ cwd?, mode?: assist|book, model?, vaultName? }` → `{ id, mode, status }`.
- `POST /api/agent/sessions/:id/prompt` `{ text }` → session view; the turn runs in the background.
- `GET /api/agent/sessions/:id/events` — SSE of `AgentEvent` (`id:`, `event:`, `data:`), `Last-Event-ID` / `?lastEventId=` replay, `event: end` after `agent_end`, `: heartbeat` every 25 s (`MT_AGENT_SSE_HEARTBEAT_MS`).
- `POST /api/agent/sessions/:id/abort` — the stream then gets `agent_end` with `error: "aborted"`.

`setAgentRuntimeFactory()` injects a fake in tests; the default lazily calls `@mt/core`'s
`createAgentRuntime` (T391) and answers 503 while that export is missing.

The shell's entry point is the toolbar chat button → right drawer (`AgentChatPanel.vue`, `lib/agent-api.ts`):
one composer row with the `assist`/`book` mode picker on the left and the send button on the right, plus a
session-history view backed by the `GET` list. The endpoint/model come from the vault entry `agent`
(`MT_AGENT_VAULT` overrides the name); `docker/seed-agent-vault.sh` seeds it in the dev stack unless
`MT_AGENT_WEB=0`, and the vault file lives under `.mt/` or `$MT_HOME` (both gitignored).

## Project selection, runs and UI settings

See [webui/runs-and-settings.md](webui/runs-and-settings.md): project selector, run start payload (`stopAfter`, `args`, `input`), replay debug snapshots, `/api/ui/settings` precedence, `/api/info`, the in-process Runner registry (`server/utils/runner-registry.ts`) and the `start.ts` project context / `projectId` sandbox rules.

## Pipeline graph & source (T268)

`GET /api/pipelines` returns `{ path, declared }[]` from `discoverPipelines()` in `@mt/core`, so `mt.json -> imports` are merged by `readMtConfig`. A malformed config surfaces as an error (500), not an empty list; declared files that do not exist are skipped.

Two read-only routes feed the UI pipeline viewer. Both take one query parameter, `declared` — the `mt.json -> pipelines` entry naming the pipeline — and both answer only for paths listed there.

- `GET /api/pipelines/graph?declared=pipelines/books.ts` →
  `{ declared, pipelines: [{ name, nodes: [{ id, kind, name, step, cardinality?, parallel? }], edges: [{ source, target }] }] }`.
  `kind` is one of `source | tool | flatMap | tap | subflow | fork | target`; `step` keeps the raw
  engine type (`batch` → `subflow`, `split` → `flatMap`, `filter` → `tool`). Node ids are
  `<pipelineId>#<1-based step>`; nested scopes prefix with `<ownerId>::`. A `fork` node carries
  `branches[]` (one lane per child pipeline with `entry`/`exit`), a `subflow`/`batch` node carries
  `container` (the child pipeline's `nodes`/`edges`); a `.fork(a, b, …)` is also `parallel: true`
  with `parallelNote: "branches run in parallel"`. The client expands branches into
  `fork → branch.entry`, branch edges and `branch.exit → next`, and flattens containers into
  group boxes (a nested container is flattened into its parent's box). Built by
  `buildPipelineGraph()` in `@mt/core` from the same explanation `mt explain` uses, so the module
  is imported (its top-level code runs) but nothing executes — no Runner, no source/tool/target,
  no run directory. Each module version is imported once per request process and explained with a
  shared `ExplainContext`, so a ladder DAG's reused stages are explained once.
  The on-disk cache fingerprint hashes only graph-relevant config (`uris`, `filters`, `defaults`,
  `settings` minus `settings.ui`); Studio layout writes go to `.mt/ui-settings.json`, never `mt.json`.
- `GET /api/pipelines/source?declared=…` → `{ declared, path, text }`. Raw file text, no import, no execution; never cached, so the editor sees the current bytes.
- `GET /api/pipelines/explain?declared=…` → `{ declared, explanation }`. The pure
  `buildExplanation()` model behind `mt explain --json` (runnable, per-pipeline steps with
  descriptions/cardinality/retry/onError/warnings). Same declared-path whitelist and error table;
  the module is imported with an mtime cache-bust so an edited file explains its new steps. No
  Runner and no run directory.
  Additive `&step=<n>` (optional `&pipeline=<id>`) trims the model to one pipeline and steps
  `1..step` in the webui layer and adds `target: { pipelineId, stepIndex }` (clamped); without
  `step` the full model is unchanged. See `docs/plans/partial-explain.md`.
- `GET /api/editor/typings` -> `{ schemaVersion, version, etag, files, compilerOptions, packages }`.
  The real `dist/**/*.d.ts` of `@mt/{core,common,tools,waypoint,filters}` plus each `package.json`,
  cached in process on package/dist mtimes and served with a strong `ETag` (bodyless `304`). The
  studio's Monaco worker registers every file at `file:///<path>` and resolves `@mt/*` through
  `compilerOptions.paths`; the client caches the payload in `localStorage` and falls back to the
  curated `MT_CORE_TYPINGS_FALLBACK` when the request fails. Editor diagnostics therefore match
  `tsc` (T447/T448).
- `GET /api/tools` → `{ schemaVersion, tools, warnings }` (T376) and `GET /api/filters` → `{ schemaVersion, filters, warnings }` (T378) — the registry catalogues: [webui/tools-registry.md](webui/tools-registry.md) (rows, size gate), [webui/filters-registry.md](webui/filters-registry.md) (code/alias/project rows, examples). `GET /api/secrets` → `{ schemaVersion, backends, warnings }` (T379) — the read-only Vault inventory: backend enabled/present status, key names and the `mt.json`/vault paths that reference them, never values.

`declared` is matched on *resolved* paths, so `pipelines/books.ts`, `./pipelines/books.ts` and the
absolute path `GET /api/pipelines` returns all resolve to the same declaration; the response echoes
the canonical `mt.json` spelling. A file that is readable but not declared is unreachable — the
route never serves an arbitrary path.

| Status | Body | When |
|---|---|---|
| 200 | `{ declared, … }` | declared pipeline resolved (graph) or read (source) |
| 400 | `{ error: "declared is required" }` | missing/blank query parameter |
| 400 | `{ error: "Path outside project" }` | path escapes the served project root |
| 404 | `{ error: "Pipeline not declared: <x>" }` | `mt.json` does not list that path |
| 404 | `{ error: "Pipeline not found: <x>" }` | declared, but the file is gone |
| 500 | `{ error: "<message>" }` | invalid `mt.json`, or the module threw while loading |

## SSE Events (`events.ts`)

Tails `.mt/runs/<runId>/events.jsonl` using file watching. Sends each appended JSON line as an SSE `data:` message with an `id:` byte offset. A reconnecting client sends `Last-Event-ID`; the route starts reading at that byte offset, so events are not replayed or duplicated. `?projectId=` resolves the run under the T203 mirror root instead of the serve root.

With `?stream=true` the response stays open and polls every 500 ms (so a run started in another process still streams). After a `done` or `failed` event is sent — including one found in the initial replay — the route writes `event: end\ndata: {}\n\n`, clears the poll timer and ends the response; a `paused` event does not close it. A vanished events file or a closed client also stops the poll.

## Live feed (`api/live/*`, T441)

Live UI data (run lists, drawer, run detail) arrives over one multiplexed cursor feed instead of per-view polling: `GET /api/live/events` (SSE) plus `GET /api/live/poll?since=&wait=` (long-poll twin) on the same event ids (`server/utils/live-events.ts` + `server/utils/live-runs.ts`).
See [webui/live.md](webui/live.md) for the cursor/ring contract, the shared run-snapshot ticker, the env knobs and the client `sse -> poll -> offline` ladder.

## Worker mode (T205)

Moved to [webui/workers.md](webui/workers.md) (size gate).

## SQLite (`server/plugins/sqlite.ts`, `server/utils/sqlite.ts`)

- `sqlitePlugin` — initializes DB on server start, creates tables if missing
- `initSqlite()` / `getDb()` / `closeSqlite()` — singleton DB access
- v1: only stores run index for quick listing (canonical data is in `.mt/` files)

## Standalone runtime (`server/standalone.ts`)

`createBackendApp()` mounts the same route handlers as Nitro on a plain h3 router, with the optional bearer middleware first; `startBackend({port,host,uiDir,ui,token,projectRoot})` resolves the token, enforces the bind guard, then
acquires a shared listener from `@mt/core`'s registry (`acquireListener`), mounts the h3 app as the
listener's `'*'` fallback, and returns `{url,port,close}`. The same listener is reused by `hs://`
sources on that `host:port`, so a pipeline ingest endpoint and the admin UI answer on one port.
Static UI: `uiDir` or the bundled map `globalThis.__MT_UI__` (URL path -> bundled file, generated by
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
3. `mt.json -> serve.tokenRef` (a ref only: `env:NAME`, `vlt:NAME`, `keepass:TITLE`, `secrets:NAME`).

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
reverse proxy. The built-in router routes share the same `/api/*` guard whenever `MT_SERVE_TOKEN` is set.

Client token input is not wired into the Vue UI, TUI or Chrome extension yet (out of scope for T202):
auth-enabled deployments use `curl` / the CLI or a wrapper that adds the header.

### Cross-process ingest forwarding

`POST /api/ingest/register {path, runId, targetUrl}` mounts `path` on the serve listener and forwards
requests to `targetUrl` (loopback-only, `http:`). A spawned `hs://` source with `MT_INGEST_PARENT`
uses it instead of binding the declared port: it binds an ephemeral loopback port, registers, and
deregisters with `DELETE /api/ingest/register {path}` on teardown. The h3 app never becomes an open
proxy: non-loopback targets and `/api/*` paths are rejected. Forwarding state lives in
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
- `.env*`, vault/KeePass/secrets files, `.git/`, `node_modules/` and `.mt/` (except output-scope
  `.mt/runs/<id>/` reads) are rejected server-side, even if a client asks for them.

`createBackendApp`/`startBackend` accept `projectRoot` (defaults to `MT_PROJECT_ROOT` or cwd); tests and
in-process servers use it to isolate mirrors and SQLite state.

### Built-in router (T197)

`createBackendApp()` mounts `createRouterApp()` from `@mt/router` (T197), so `mt serve` answers the admin API/UI
**and** the router API on one port: `/api/chat/completions`, `/api/translate*`, `/api/pool`, `/api/models`,
`/api/dashboard`, `/api/logs`. Router is on by default; `--no-router` opts out. `/api/health` belongs to the webui
(the router's health+vault info lives at `/api/pool` when built in). Router token and rate-limit middleware stay
scoped to the mounted router routes; the admin API never requires `MT_ROUTER_TOKEN`. Allowed import direction:
`webui → router` only — the router itself still imports no `@mt/*` (`layers.arch.test.ts` pins it).

SQLite driver (`utils/sqlite.ts`): `bun:sqlite` under Bun (built in, bundled in the binary), `better-sqlite3`
(native addon, optional dependency of `mt`) under Node. Both are used through a minimal `Database` interface
(`exec`/`prepare().run`/`close`).

## Frontend Integration

The Vue 3 components package (`@mt/components`) is served by the standalone runtime (see above): from disk
(`mt` npm package `dist/ui`) or bundled in the Bun binary. In dev, Vite proxy handles UI requests. The UI talks to the built-in router same-origin (cost/pool/logs panels); there is no separate router UI to link out to (T197).

**Frontend build.** `pnpm --filter @mt/components build` (vite) → `packages/components/dist/`. `mt serve` finds
it through `findUiDir()` in `packages/cli/src/commands/serve.ts` (npm layout, or `MT_UI_DIR` to point at an
explicit directory); `packages/mt/scripts/build-bin.ts` embeds the same `dist/` into the single-file binary. The installable PWA shell (manifest, icons, `offline-sw.js`, the `/mt` prefix rules) is documented in [webui/pwa.md](webui/pwa.md).

Dev HMR is configured by `packages/components/vite.config.ts` through `MT_UI_HMR*` (dev-only, ignored by `vite build`): `MT_UI_HMR=off` disables it, `MT_UI_HMR_PATH` sets the WebSocket path (tunnelstack `/mt/`), `MT_UI_HMR_CLIENT_PORT` / `MT_UI_HMR_PROTOCOL` (`ws` \| `wss`) point the client at the public tunnel endpoint.
A WS-blocking gateway logs failed `wss://…` attempts and the UI keeps working; the production build has no HMR client at all. See [installation/docker.md](../guiding/installation/docker.md).

Offline shell: [webui/offline-shell.md](webui/offline-shell.md) — generated `sw.js`, versioned cache, static/API strategies.

**Test environments.** `packages/components/vitest.config.ts` defaults to `node`; suites that mount
components or touch DOM APIs run in `happy-dom`, and only `App.actions` (phased data-attribute flush)
plus `lib/notifications` (clipboard-unavailable case) still use `jsdom`. New pure-logic test files get
the node default for free — add a glob only when the suite genuinely needs DOM APIs.

## Key Files

```text
packages/webui/
├── nitro.config.ts       # Nitro config (dev only: `pnpm dev`, `build:nitro`)
├── tsconfig.build.json   # builds server/standalone.ts -> dist/
├── server/
│   ├── standalone.ts     # createBackendApp / startBackend (h3 app on a shared listener)
│   ├── middleware/       # Nitro dev: router mount + bearer guard
│   ├── plugins/          # Nitro dev: router runtime + SQLite
│   ├── routes/api/…      # handlers listed above
│   └── utils/            # auth, ingest, sqlite, runner/worker registries
└── tests/                # API, arch, standalone, router-secrets and fixture suites
```

## Important Constraints

- The backend reads `.mt/` files for canonical data — never writes them (only the Runner does); SQLite is a queryable index, not the source of truth; `runner-registry` only holds Runners for the current process lifetime — cross-process runs need file-based coordination

## Running

`pnpm dev --filter=@mt/webui` (Nitro hot reload), `pnpm build --filter=@mt/webui` (tsc -> `dist/standalone.js`), or `mt serve [--detach]` from the single-file binary.
