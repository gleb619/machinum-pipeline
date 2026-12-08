# CLI — key files and commands

> Part of [the CLI steering doc](../cli.md).

## Key Files

### `src/index.ts`

Entry point: `main()` function, arg parsing, dispatch to command modules. Handles top-level errors and process exit codes.

### `src/commands/tools.ts`

`mt tools list` / `mt tools call`.

`list` merges two sources: the built-ins of `@mt/tools`, loaded with a lazy `import('@mt/tools')`
(the package is optional — a missing one only prints a warning on stderr), and every tool used by
the tool steps of the pipelines declared in `mt.json` (`listToolMatches`, sorted by name then
pipeline id); `--pipeline <file>` restricts the scan to one file. A tool present in both sources
keeps one row: `source: 'builtin'`, `category` from the `category([...])` annotation,
`description` from the `tool()` annotation (falling back to `description`), `args` (declared `ToolArg[]`
or `null`), and the declaring pipelines collected in `usedBy`. Markdown table by default; `--json` prints
`{ schemaVersion: 1, tools: [...] }`. Warnings go to stderr, the document to stdout.

`call` resolves the name pipeline-first with `findTool` (a name used by more than one pipeline is
an error; `--pipeline` disambiguates), then falls back to the `@mt/tools` built-ins.
With `--info`, it prints the tool name, version, description, cacheable/idempotent flags, and an aligned
table of declared `ToolArg` arguments (NAME | TARGET | DIRECTION | TYPE | REQUIRED | DEFAULT | DESCRIPTION),
or `No args declared for this tool.` when none are declared, and exits 0 without invoking or reading stdin.
DIRECTION shows `arg.direction ?? 'in'`; `list --json` passes a declared `direction` through per arg.
Otherwise, input: piped stdin is parsed as a JSON Exchange (`toExchange`); otherwise the flags build one — `--item` is
parsed as JSON when it parses and kept as a raw string otherwise, `--meta` must be a JSON object
and is merged over the envelope meta, and each repeatable `--var k=v` goes through `withVariable`.
With neither stdin nor `--item` the command prints usage instead of hanging. The tool runs in the
shared standalone context of `utils/standalone-tool-context.ts` (same as `mt tool`:
`loadGlobalContext` + a `tool-<uuid>` run, checkpoint `standalone`, stderr logger). Default output
is the resulting `item` — printed raw when a string, otherwise as pretty JSON; `--json` prints the
whole Exchange. Logs stay on stderr.

### `src/commands/agent.ts`

`mt agent` (T392) is a thin REPL/one-shot shell over `@mt/core`'s `AgentRuntime` (T391); it owns no
Pi import — `createRuntime` defaults to `createAgentRuntime`, which loads Pi lazily. `-p/--prompt` runs
one turn and exits (1 when the turn fails or is aborted), otherwise stdin lines are turns until EOF or
`.exit`/`.quit`. `--mode assist|book`, `--model`, `--cwd`, `--json`. Assistant text goes to stdout
(each `AgentEvent` as a JSON line with `--json`); tool trace, notices and errors are `formatLogLine`
lines on stderr via `createStderrLogger`. Ctrl-C calls `runtime.abort()` for the running turn and the
REPL continues. `deps.createRuntime` / `deps.lines` are test seams. A runtime failure exits 1 with the
resolver's message (`Error: …`), which never carries a secret.

### `src/commands/worker.ts`

`mt worker` is the dial-out side of T205. It registers with `POST /api/workers`, mirrors the main
project with `GET /api/sync/manifest?scope=project` + `GET /api/sync/files?scope=project` into
`.mt/worker/<slug>-<hash8>/`, and consumes `GET /api/workers/:id/signals` (SSE, `Last-Event-ID`
replay, reconnect/backoff; long-poll fallback after repeated SSE failures). Signals:
`project-changed`, `run`, `resume`, `pause`, `cancel`, `drain`.

Spawn rule matches `detachServe`: `process.execPath` plus `process.argv[1]` unless the compiled Bun
binary (`argv[1]` starts with `/$bunfs`). The child is `mt run <pipeline> --run-id <id> --report-to
<mainUrl>` in the mirror root; the resolved bearer token reaches it only via
`MT_WORKER_MAIN_TOKEN` (never argv). `--max-runs` bounds concurrent children. A non-zero child exit is
reported as `failed` and the worker survives; `pause` sends SIGINT, `cancel` SIGTERM; `drain` stops
accepting queued runs, waits for active children, then exits 0.

### `src/commands/run.ts`

`--only <spec>` selects chapters for one local run (comma list + inclusive ranges `1,2,3`, `1-3`). `parseChapterSelection` validates strictly; the CLI writes the sorted value to `MT_ONLY_CHAPTERS` before the pipeline import and `loadGlobalContext()`, then restores it. `--remote`, `--on`, and `--tags` reject `--only`. `mt resume` reuses the recorded `context.json` selection; a conflicting shell value is ignored.

1. `loadGlobalContext(projectRoot)` → `GlobalContext` (from `@mt/core`; no CLI-local `mt.json` parsing)
2. `loadRunnable(file, name?)` → `Pipeline | Process` (named export → default process → implicit process)
3. `runLifecycleScript(ctx, 'start')` → no-op unless `scripts.start` is defined in mt.json
4. Pipeline: `new Runner(pipeline, ctx)` → `runner.start()`; process: `proc.run(ctx, { onRunner })`, one
   Runner per pipeline (sync sequential, or `Promise.all` in `'parallel'` mode)
5. Listen for SIGINT → pause the pipeline Runner (or every collected process Runner) →
   `runLifecycleScript(ctx, 'stop')` → `runLifecycleScript(ctx, 'exit')`
6. On main run failure → `runLifecycleScript(ctx, 'error')`
7. `runLifecycleScript(ctx, 'end')` in a finally-style path (runs on success AND failure; an
   end-hook error is logged as a warning and never masks the main outcome)
8. `runLifecycleScript(ctx, 'exit')` before the process exits

Hidden worker-child flags: `--run-id <id>` replays the main-minted run id into `RunnerOptions.runId`;
`--report-to <url>` tails the child's `events.jsonl` and POSTs ≤500-line NDJSON batches to
`POST /api/runs/:id/events` (offset advances only after a successful POST). `--on <worker>` and
`--tags a,b` call the main start route with `worker`/`tags` instead of starting locally; the client then
follows the main SSE stream.

### `src/commands/explain.ts`

`mt explain` — static declaration view. `loadRunnable()` selects and imports the runnable (top-level module code executes); `readMtConfig()` supplies URI aliases, defaults and `scripts.*`; the command renders Markdown or a stable `schemaVersion: 1` JSON object (`--json`). It never calls `Runner.start()`, `source.start()/resume()`, `tool.invoke()`, `target.open()` or a lifecycle hook, so no run id or `.mt/runs/<runId>/` directory appears. Output covers: per-pipeline dataflow and steps, cardinality, effective retry/onError (same `resolveRetryPolicy` merge as the Runner), tool-step concurrency (same `Number.parseInt` rule as `runTool`; items run through ordered `mapConcurrent`), cacheable/idempotent flags (cacheable tools later memoize under `.mt/cache/<hash>.json`; explain writes none), declared `envDefaults`, the declared `mt.json` LLM pick (env overrides noted), nested fork/subflow/batch pipelines, lifecycle hooks, state machine, event order/types, checkpoint node patterns, and every `run.log`/`logs/<stepId>.log`/`events.jsonl`/`dead-letter.jsonl`/`artifacts/` path. URI-string sources/targets are resolved through the URI registry (construction only, no I/O), so `lifestyle`/`resume()`/`checkpoint()` capabilities are reported for them too; a failed resolution becomes a warning. Warnings also cover unresolved URI aliases, distinct pipelines sharing an id, and hand-built invalid steps.

### `src/commands/info.ts`

`mt info [--json] [--runs <n>]` — read-only project/state report. It imports no pipeline module and starts no Runner, source, tool, target or lifecycle hook, so it creates no run id and writes nothing under `.mt`. Output has three parts:

1. **Effective `mt.json`** — `imports` deep-merged over the base config, then merged over `DEFAULT_MT_CONFIG` so defaults are visible. Credential-looking keys (`apiKey`, `apiKeys`, `token`, `secret`, `password`, `credential`, `auth`, `private-key`, `access-key`, `client-secret`) and credential-looking string values are masked as `***` recursively. `.env` and vault contents are never read; only existence booleans are reported.
2. **`.mt` state** — total size in bytes/MB, breakdown by top-level entry (`runs/`, `cache/`, `vault.json`, `master.key`, `backend/`, `router/`, `other`), run counts by state, the latest run, and per-run status/pipeline/started/duration/size. `steps.done` is the number of unique `step-done` ids in `events.jsonl` (top-level steps have no checkpoint node), `steps.events` counts every event (resumes repeat ids), and `steps.checkpoint` counts nested fork/subflow/batch nodes. Also reports dead-letter count (complete lines only) and the slowest steps (top 5) from `step-done` event deltas — accurate for linear runs, approximate when parallel fork branches interleave. A missing `.mt` is valid: zero/empty values, exit 0.
3. **Runtime** — node version/platform/arch, plus secrets-presence booleans (env file, vault, master-key location).

`--json` writes one stable `schemaVersion: 1` document to stdout on success; `--runs <n>` limits the run list (default 10, `0` = all). `--help` wins over other flags. Invalid flags exit 1 with usage; malformed config errors are sanitized so a syntax-error excerpt cannot echo credentials. The JSON `steps` object is `{ done, events, checkpoint: { total, done, failed, inProgress, pending } }`.

### `src/commands/install.ts`

`mt install` — runs the `scripts.install` pipeline from mt.json via the shared
`commands/utils/lifecycle.ts` helper (`runLifecycleScript(ctx, name)`): resolves the script path
inside the project root, `importPipelineModule`, `default ?? pipeline` export,
`new Runner(...)` → `runner.start()`. Exits 1 with a clear message when `scripts.install` is
undefined or the script file is invalid. Before running the hook it calls `ensureSlotScaffold()`
so an existing project gains any missing `slots/*.ts` templates and `mt.json` slot keys.

### `src/commands/init.ts`

`mt init` scaffolds `mt.json`, `.mt/`, `.gitignore` entries, `.mt/master.key` and the slot
templates. Slot scaffolding is shared with `install` via `commands/utils/slot-scaffold.ts`:

- `ensureSlotScaffold(projectRoot)` writes `slots/metrics.ts` and `slots/git.ts` **once** — an
  existing file is skipped even under `--force`, because the operator edits it. It also adds the
  missing `meta.slot` (`"main"`) and `slots{}` keys to `mt.json`; an existing `slots` block is
  never touched.
- The generated bindings come from `SLOT_TEMPLATES` (`@mt/waypoint` supplies the template source
  text, `@mt/tools` the tools they reference): metrics is `enabled: true` for every pipe, git is
  **`enabled: false`** — auto-commit is opt-in. `mt init --force` carries an existing
  `meta`/`slots` block over instead of regenerating it.
- `logSlotScaffold()` prints `Created`/`Skipped` lines plus `Added slot templates to mt.json`.

### `src/commands/resume.ts`

Same as `run.ts` but calls `runner.resume(runId)` instead of `runner.start()`, and runs
`runLifecycleScript(ctx, 'resume')` before resuming. On resume failure it also runs
`runLifecycleScript(ctx, 'error')`. `state.json` is always read for `pipelineId`; the pipeline file is
the explicit `[pipeline.ts]` argument when given, otherwise `pipelineFile` recorded in
`.mt/runs/<runId>/state.json` (written by `mt run` since T096). The pipeline is then found by matching
`pipelineId` against module exports, including pipelines nested in a process export. A process itself cannot
be resumed: if only a non-matching process is found, the command explains that the run belongs to one of its
pipelines. Runs started by older versions without a recorded file get an error naming the exact
`mt resume <runId> <pipeline.ts>` fallback. `Runner.resume()` throws `pipelineId mismatch` when the loaded
pipeline's `id` differs from the recorded run.

### `src/commands/serve.ts`

- `serveCommand()` lazy-imports `@mt/webui/standalone` and calls `startBackend()` (plain h3 on `node:http`; no Nitro
  at runtime). SIGINT/SIGTERM close the server. UI dir: `$MT_UI_DIR` > `<pkg>/dist/ui` > `packages/components/dist`;
  in the Bun binary the UI is bundled (`globalThis.__MT_UI__`).
- `detachServe()` re-spawns `process.execPath` (the binary when compiled) detached, waits for `spawn` and a 5 s
  loopback `GET /api/health`, writes the pid on success, and otherwise prints the last 40 `server.log` lines, exit 1.
- `parseArgs()` handles `--port`, `--host`, `--token-ref`, `--no-router`, `--detach`
- `--token-ref <ENV_OR_REF>` is the only token input (there is **no** plaintext `--token`): a bare value names an
  environment variable, `env:NAME` does the same explicitly, and `vlt:` / `keepass:` / `secrets:` refs resolve
  through `@mt/core`. The foreground path resolves it with `resolveServeTokenRef()` and passes the token to
  `startBackend`; `--detach` forwards the **ref** in argv, never the resolved secret (process lists are public).
  With no flag, `startBackend` falls back to `MT_SERVE_TOKEN` then `mt.json -> serve.tokenRef`; a non-loopback
  `--host` without a resolvable token refuses to start.

### `src/commands/remote.ts` + `src/utils/remote-client.ts`

`mt remote sync` is a thin CLI over the reusable HTTP client (T204/T205 also call it):

1. `resolveRemoteConfig(root, overrides)` reads `mt.json -> remote` (`url`, `tokenRef`, `projectId`,
   `sync.include/exclude/maxFileBytes/mode`) and resolves the token through the core vault
   (`env:NAME`, `vlt:`, `keepass:`, `secrets:`; never prints it). A bare `tokenRef` names an env var,
   while the `MT_SERVE_TOKEN` fallback is the token itself unless it is an `env:`/vault ref.
   `remote.sync.mode: "git"` is rejected.
2. `assertRemoteCompatible()` calls `GET /api/health` and refuses an `mt` major.minor mismatch
   (`--allow-version-mismatch` overrides) or a different `syncVersion`.
3. Push: `collectSyncScope` → `buildManifest` → `diffManifests` against the remote manifest; uploads
   added/changed files as length-prefixed frames in ≤64 MB requests, optionally sends delete frames
   for `--prune`. Pull: remote `scope=outputs` (`runId` optional) → verified downloads → atomic local
   writes (`.mt/runs` allowed only here).
4. Both directions compare against the last successful hashes in
   `.mt/remote/<projectId>.sync.json`; a remote/local file that changed on both sides is a conflict
   unless `--force`. `--dry-run` prints add/update/delete lines and writes nothing.
5. `--watch` runs the initial push, then `fs.watch(root, { recursive: true })` with a 300 ms debounce;
   protected paths (`.mt`, `.git`, `node_modules`, `.env*`, vault files) are ignored.

`remote-client.ts` exports the manifest/file helpers plus `resolveRemoteToken`, `readSyncState` /
`writeSyncState`, `syncProjectPush` and `syncProjectPull`; the frame encoder is exported for tests.

### `src/utils/logger.ts` — `DuplexLogger`

Writes to both console and `<logDir>/<runId>/run.log`; implements `Logger` from `@mt/core`. Both
sinks use `formatLogLine()` from `@mt/core` (`<ISO-ms> [<LEVEL>] <message>`, markdown-escaped,
CR/LF escaped as `\n`), so console and file lines are byte-identical apart from the trailing
newline. With `--json`/`--jsonl` (`extractLogFormat()`) both sinks use `formatJsonLogLine()`
instead: one `{ ts, level, message, meta? }` object per line. Lines logged before `setRunId()` are
buffered and flushed to the run log.

`run.log` holds the CLI lifecycle lines only. The same format is passed to every `Runner`
(`logFormat`) and lifecycle-hook Runner, so engine/tool/source/target lines on the console and in
`logs/<stepId>.log` are JSONL too; `mt run --json` therefore produces one parseable JSONL stream.
`--remote`/`--on` runs execute in another process, so their `run.log` and step logs keep that
process's format; the flag only formats the local console there.

### `src/utils/remote-run.ts` — remote run client

`runRemotePipeline()` and `resumeRemotePipeline()` implement the T204 flow on top of
`remote-client.ts`: compatibility/capability preflight, source push, `POST /api/runs/start` with
`projectId`, SSE consumption (`Last-Event-ID` reconnect into `DuplexLogger`), incremental artifact
pulls every 5 s plus a final pull, and Ctrl+C → remote pause. They return `{ runId, state, exitCode }`;
`run.ts`/`resume.ts` own the process exit. `--token-ref` resolves through the same env/vault helper as
`mt remote sync`; no secret enters argv.

### `src/commands/router.ts`

- `routerCommand()` lazy-imports `@mt/router/standalone` and calls `startRouter()`; keys come from
  `loadGlobalContext()` (`mt.json → secrets.envFile`, `process.env` wins) as `OPENROUTER_API_KEYS`;
  API-only since T197 — the UI lives in the admin components package (`mt serve`)
- `detachRouter()` re-spawns `process.execPath ... router` detached; PID + logs under `.mt/router/`
- No `--token` flag: the bearer token is `MT_ROUTER_TOKEN` only, and the router's bind guard refuses a
  non-loopback `MT_ROUTER_HOST` / `--host` without it — see [router.md](../router.md#security-model-t119)

### `src/commands/mcp.ts`

`mt mcp` — lazy-imports `@mt/mcp/server` and calls `startMcpServer()`; the MCP server speaks
line-delimited JSON-RPC 2.0 on stdin/stdout (`initialize`, `tools/list`, `tools/call`,
`resources/list`, `resources/read`), stdout carries the protocol only, every notice goes to
stderr. The project root is `MT_PROJECT_ROOT`, falling back to the cwd. `agent_init` /
`agent_prompt` expose the mt agent to the client (see [mcp.md](../mcp.md)). The package is
loaded lazily so the CLI starts without it.

### `src/commands/vault.ts`

`mt vault` — `list` / `show` / `add` / `rm` / `path` / `init` over the `@mt/core` vault. Plaintext keys are never written: `add` moves `--api-key(s)` into the secrets store (`secrets:<name>`), secrets commands never prompt (default password fallback + warning). Writes go
through `saveVault` (atomic, mode 0600). Secrets are masked in every output unless `--reveal` is
given. `--user` targets `~/.mt/vault.json`, otherwise `<project>/.mt/vault.json`; `MT_VAULT` wins
over both. `list`/`show` and the file-editing flows load with `resolveRefs: false` so stored
`vlt:` / `keepass:` / `secrets:` refs display and round-trip unchanged. `vlt-install` runs `installVlt()`
(prints path + version); `vlt-status` prints binary location, version and session state (probes
`vlt find`, never prints secrets). `keepass-init` / `keepass-add` / `keepass-list` /
`keepass-status` manage the KeePass backend (`--path`, `--key-file`, `--secret`, `--username`,
`--group`); the master password comes from `MT_KEEPASS_PASSWORD` / `_FILE` or a hidden TTY prompt,
and no secret is ever printed. `secrets-init` / `secrets-add` / `secrets-list` / `secrets-status` manage
the encrypted secrets store (`--path`, `--secret`, `--username`, `--notes`, `--force`); the master
password comes from `MT_SECRETS_PASSWORD` / `_FILE` or a hidden TTY prompt. `secrets-add --kid <kid>`
seals under a chosen encryption key. `secrets-rekey` changes the master password (new one via
`--new-password-file`, `MT_SECRETS_NEW_PASSWORD(_FILE)` or a confirmed hidden prompt); `secrets-rotate <name>`
replaces a secret value (`--value-file`, stdin or hidden prompt); `secrets-keyring
generate|add|list|use|retire|rm|rotate` manages the encryption keys (`--kid`, `--enc-key-file`,
`--note`, `--no-activate`, `--reencrypt`, `--force`). Passwords, secret values and encryption keys are
never accepted as CLI argument values and never printed. The router reads those same files as upstream key sources
([router.md](../router.md#vault-t118)). Details: [docs/vault.md](../../guiding/vault.md).

### `src/commands/skill.ts`

`docs/SKILL.md` is the single source. `scripts/gen-skill.mjs` (run by `pnpm --filter=@mt/cli build` and `gen:skill`; `--check` verifies) writes the committed `src/generated/skill-content.ts` (`SKILL_MD`, `SKILL_VERSION`), so the text ships inside the npm package and the Bun binary with no runtime read of `./docs`. Editing `docs/SKILL.md` without regenerating fails `skill.test.ts`. Keep the preset table (`SKILL_TARGETS`) small.

### `src/commands/master-key.ts`

`mt vault master-key generate [--user] [--path <file>] [--force] [--rekey]` / `status` / `show-path`, and `ensureProjectMasterKey()` used by `mt init`. Generate writes via core `writeMasterKeyFile` (0600, atomic); refuses to overwrite a key file without `--force`, refuses when a secrets store exists unless `--rekey` (re-wraps via `rekeySecretStore`, key file rolled back on failure; refused when the password comes from `MT_SECRETS_PASSWORD(_FILE)`) or `--force`. The key is never printed or taken as an argument. `mt init` creates `.mt/master.key` (skip: `--no-master-key`; auto-skip when a key is configured or a secrets store exists), gitignored via `.mt/master.key` and `*.key`.

### `src/utils/gitignore.ts`

`ensureIgnorePatterns()` — appends the missing ignore lines (`.mt/`, `vault.json`, `*.vault.json`,
`.mt/vault*`, `*.kdbx`, `*.secrets.json`, `.mt/master.key`, `*.key`) to `.gitignore`; idempotent, never duplicates a line.

### `src/utils/args.ts`

`parseInitArgs()` — parses `mt init` flags (`--settings <json>`/`-s`, `--force`); unknown flags fail with usage. `--force` overwrites an existing `mt.json`/`pipelines/example.ts` (without it `initCommand` refuses, exit 1).

## Adding a New Command

1. Create `packages/cli/src/commands/<name>.ts` exporting an async function
2. Wire into the dispatch in `packages/cli/src/index.ts`
3. Add to help text in `index.ts`
4. Write tests in `packages/cli/tests/commands/<name>.test.ts`

## Tests

```text
packages/cli/tests/
├── index.test.ts              # Top-level dispatch
├── index.arch.test.ts         # Arch: all commands registered
├── commands/
│   ├── run.test.ts            # run command (mock Runner) + start/end lifecycle hooks
│   ├── explain.test.ts        # explain Markdown/JSON, aliases, nested forks, processes; no .mt writes
│   ├── install.test.ts        # install command (mock Runner): missing/absent script
│   ├── resume.test.ts         # resume command
│   ├── init.test.ts           # init scaffolding
│   ├── agent.test.ts          # mt agent: one-shot/REPL turns, abort, JSON events, exit codes
│   ├── list.test.ts           # ls runs output format
│   ├── inspect.test.ts        # inspect checkpoint tree, events, step logs
│   ├── skill.test.ts          # skill output/install/out/usage + drift guard vs docs/SKILL.md
│   ├── tool.test.ts           # tool stdin/stdout pipe
│   ├── tools.test.ts          # mt tools list/call: catalogue, flags, built-in fallback
│   ├── vault.test.ts          # vault command (init/add/list/show/rm/path)
│   ├── remote.test.ts         # remote sync push/pull/dry-run/prune/conflict + two in-process servers
│   ├── run.remote.test.ts     # remote run e2e: push -> start -> SSE -> pull, failure, pause, resume
│   ├── worker.e2e.test.ts     # worker e2e: register -> mirror -> child -> events -> crash -> drain/lost
│   ├── router.arch.test.ts    # Arch: router command wiring + lazy @mt/router/standalone import
│   ├── mcp.test.ts            # mt mcp: JSON-RPC over stdio (initialize, tools/list)
│   └── serve.arch.test.ts     # serve command shape
└── utils/
    ├── logger.test.ts         # DuplexLogger behaviour
    └── args.test.ts           # arg parsing
```

## Dependency Rule

`@mt/cli` imports from `@mt/core` only. `@mt/webui/standalone` (`mt serve`),
`@mt/router/standalone` (`mt router`) and `@mt/mcp/server` (`mt mcp`) are reached through lazy
`await import()` — never statically;
`--detach` additionally re-executes the `mt` binary as a child process.
