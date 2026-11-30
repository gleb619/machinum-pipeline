# WebUI: project selection, runs and UI settings

← [webui.md](../webui.md)

## Project selection and run actions

`GET /api/projects` lists sibling projects with an `mt.json`; the UI path carries the optional id
(`/mt/p/<id>/#/pipelines`), mirrored as `x-mt-project`. Unknown/invalid ids keep the base root.
`GET /api/runs/:id/inspect` mirrors `mt inspect` (state, checkpoint tree, log tail, dead letters);
when the run was started with `stopAfter`, it also returns `debug: DebugSnapshot | null`:
`{ runId, pipelineId, stepIndex, step: { stepId, name, index, type }, before: DebugExchange,
after: DebugExchange, exchange /* = after */, durationMs, at }`. `before`/`after` let the run view
show what entered and left the selected step; non-tool steps record the yielded envelope for both.
`inspect` also returns `pipelineFile`, `logFiles: { name, lines, bytes }[]` and a `logTail` merged
from `run.log` plus every `logs/*.log` (step-log lines prefixed with the file name), so ordinary
runs do not look log-less. `POST /api/install` runs `mt.json -> scripts.install`
(missing = 400, concurrent = 409).

`POST /api/tools/run` invokes one tool standalone through the same contract as `mt tool`:
body `{ declared, pipelineName?, toolName, input }`, response
`{ id, toolName, pipelineId, output, durationMs, logs }` (`output` is the persisted exchange, no
`meta`). Tool nodes in the graph use this route; pipeline-level Run keeps `/api/runs/start`.

`POST /api/runs/start` accepts the graph run sheet payload:

- `stopAfter?: { stepIndex: number }` — replay-to-step: the Runner pauses after that 1-based engine
  step (state `paused`, resumable) and writes `.mt/runs/<id>/debug.json`.
- `args?: Record<string, string>` — tool input values; validated as a flat string map (400 otherwise).
- `input?: unknown` — JSON override for the first root exchange (`{ item?, meta?, variables? }`;
  a scalar/unknown shape means `{ item }`). Both seed the first fresh root-source envelope only,
  never a resume or a fork/subflow child.

## Runner registry (`server/utils/runner-registry.ts`)

In-process registry mapping `runId → Runner` for runs started via the API. Methods: `registerRunner`, `getRunner`, `removeRunner`.

Used by `/api/runs/:id/pause`, `/api/runs/:id/resume` and `/api/runs/:id/stop` to reach the live Runner object.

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

## Pipeline graph cache

`GET /api/pipelines/graph` stores its result in `.mt/cache/graph/<fingerprint>.json` (fingerprint =
declared + pipeline mtime/size + `mt.json` mtime) behind the in-memory cache. Memory hit ~0.7 ms,
disk hit ~1.5 ms; the first cold build still imports and explains the module. When the fingerprint
changes the route keeps serving the last good graphs and revalidates in the background
(`?revalidate=sync` forces a blocking rebuild). Responses carry a stable `ETag` and
`Cache-Control: private, max-age=0, must-revalidate`; `If-None-Match` returns `304`.

## UI settings

`GET /api/ui/settings` → `{ ui }` returns the durable document: `mt.json -> settings.ui` read
through `readMtConfig` (so `imports` are merged) as a **read-only base**, with
`.mt/ui-settings.json` deep-merged over it. `PUT /api/ui/settings` takes `{ ui }`, validates the same
field rules as the client schema (`components/lib/ui-settings.ts`: `mode`, clamped `split`,
`sidebar.collapsed`, `sidebar.panel`, free-form `editor`, free-form `policies`) and deep-merges
**only the supplied fields** into that overlay file with `atomicWriteFile`; the answer is the
effective document (base under overlay). `policies` stores flow run-policy overrides
as `{ global?: Policy, nodes: { [nodeId]: Policy } }` (`retry`, `onError`, `concurrency`); the graph
details panel writes per-node entries and Settings writes `global`.

`mt.json` and every imported config file are never written: UI preferences belong to the machine,
not the project, and a tracked `mt.json` rewrite dirties the repo (and reorders its keys). `.mt/` is
gitignored at the repo root and in every sample, so the overlay never reaches git and stays out of
the sync scope. A missing project `mt.json` is no longer created; a missing or corrupt overlay is
treated as `{}` (the base wins), while a malformed `mt.json` still answers 500 and leaves both files
untouched; malformed input is 400.

The browser keeps `localStorage['mt-ui-settings']` as an immediate override. Precedence is
local > overlay > `mt.json` base (with imports) > built-in `UI_DEFAULTS`; the store writes local
first and debounces the PUT by 300 ms. Old keys `mt-sidebar`, `mt-split`, `mt-graph-visible` migrate
once and are removed.

Viewer/drawer/memory preferences ride the same document: `views: { [surface]: 'pretty'|'diff'|'raw' }`,
`drawerSizes: { [kind]: 'sm'|'md'|'xl' }` and `memory: { keepAliveTabs (1-20), maxOpenTabs (0-100,
0 = unlimited), pauseBackground }`. Record patches deep-merge; `components/ValueViewModes.vue`
persists its mode through `useViewMode(surface)` and drawers through `useDrawerSize(kind)`, both of
which take the store from `provideUiSettings` and fall back to `mt-view-mode:<surface>` /
`mt-drawer-size:<kind>` when no provider is mounted. See `docs/plans/view-settings.md`.

## Project info (`/api/info`)

`GET /api/info` is the browser-safe counterpart of `mt info`: project name/root/config path and
declared imports, the effective config (`readMtConfig` + built-in defaults) with every
credential-looking key masked (`apiKey`, `token`, `password`, …; `secrets.envFile` stays readable),
`.mt` root/existence/total bytes/top-level entries, a run summary plus the ten most recent
`.mt/runs/*/state.json` records, secrets paths/presence (never contents) and the Node runtime. A
malformed `mt.json` is a 500; unreadable run state is skipped with a warning.
