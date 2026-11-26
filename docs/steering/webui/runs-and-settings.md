# WebUI: project selection, runs and UI settings

← [webui.md](../webui.md)

## Project selection and run actions

`GET /api/projects` lists sibling projects with an `mt.json`; the UI path carries the optional id
(`/mt/p/<id>/#/pipelines`), mirrored as `x-mt-project`. Unknown/invalid ids keep the base root.
`GET /api/runs/:id/inspect` mirrors `mt inspect` (state, checkpoint tree, log tail, dead letters);
when the run was started with `stopAfter`, it also returns `debug: DebugSnapshot | null`
(`{ runId, pipelineId, stepIndex, exchange: { id, item, meta, variables }, at }`) so the UI can show
the exchange that left the selected step. `POST /api/install` runs `mt.json -> scripts.install`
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

## Project info (`/api/info`)

`GET /api/info` is the browser-safe counterpart of `mt info`: project name/root/config path and
declared imports, the effective config (`readMtConfig` + built-in defaults) with every
credential-looking key masked (`apiKey`, `token`, `password`, …; `secrets.envFile` stays readable),
`.mt` root/existence/total bytes/top-level entries, a run summary plus the ten most recent
`.mt/runs/*/state.json` records, secrets paths/presence (never contents) and the Node runtime. A
malformed `mt.json` is a 500; unreadable run state is skipped with a warning.
