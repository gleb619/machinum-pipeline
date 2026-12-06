# Lifecycle — phase map through run state machine

> Part of [the lifecycle guide](../lifecycle.md).

## 1. Phase map

```text
BOOTSTRAP → INITIALIZATION → ENVIRONMENT PREPARED → CONTEXT PREPARED → CONTEXT LOADED
          → RUN/TOOL LIFECYCLE → STARTED/READY → WORKING → FINISH → SHUTDOWN
```

These are documentation phases, not code states. The only *code* state machine is the run state
machine (§5). Each phase below names the function that does the work.

`mt explain` takes a short path: BOOTSTRAP → INITIALIZATION (pipeline import) → read `mt.json` →
render. It never enters phases 4–10 and does not build a `GlobalContext`, load `.env`, resolve the
vault, construct a `Runner` or run a hook (see §3a).

```mermaid
flowchart LR
  A[1 BOOTSTRAP<br/>binary + arg dispatch] --> B[2 INITIALIZATION<br/>side-effect imports,<br/>pipeline module import]
  B --> C[3 ENVIRONMENT PREPARED<br/>mt.json eval + imports merge,<br/>.env, process.env]
  C --> D[4 CONTEXT PREPARED<br/>defaults, settings, uris,<br/>GlobalContext + vault]
  D --> E[5 CONTEXT LOADED<br/>logger, hook scripts,<br/>Runner + RunContext]
  E --> F[6 RUN/TOOL LIFECYCLE<br/>Runner.start / resume]
  F --> G[7 STARTED / READY<br/>state=running, 'started' event]
  G --> H[8 WORKING<br/>source → tools → target]
  H --> I[9 FINISH<br/>done / failed / paused]
  I --> J[10 SHUTDOWN<br/>end/exit hooks, flush, exit code]
```

### Where does X happen? (quick answer)

| Concern | Phase | Code |
|---|---|---|
| Binary / arg dispatch | 1 Bootstrap | `cli/src/index.ts` `main()` |
| `mt explain` (import + `mt.json` read + render) | 2 → 3 (read-only) | `loadRunnable()`, `readMtConfig()`, `renderExplanation()` in `explain.ts`; skips phases 4–10 (§3a) |
| `import '@mt/waypoint'` (URI scheme registration) | 2 Initialization | top of `cli/src/commands/run.ts` — ES import side effect, runs at module load |
| Pipeline `.ts` import (user code executes here) | 2 Initialization* | `importPipelineModule()` ← `loadPipeline()` in `run.ts` |
| `mt.json` read + `imports` deep-merge | 3 Environment | `readMtConfig()` in `core/src/config.ts` |
| `.env` (`secrets.envFile`) load | 3 Environment | `loadEnv()` / `parseEnvFile()` |
| Config eval → defaults/retry/concurrency validation | 4 Context prepared | `loadGlobalContext()` → `resolveRetry`, `resolveConcurrency` |
| `uris` alias table | 4 (stored) / 8 (expanded) | stored in `settings.uris`; expanded by `registry.expandAliases()` per source/target step |
| **Vault load** (files + secret refs) | 4 Context prepared | `loadVault()` inside `loadGlobalContext()` |
| **Vault ref resolve** (`vault://entry/model`) | 8 Working (lazy, per tool call) | `resolveLlmConfigFromCtx()` → `expandVaultRef()` → `resolveVaultRef()` |
| Logger creation | 5 Context loaded | `new DuplexLogger(.mt/runs)` |
| `scripts.start` hook | 5 Context loaded | `runLifecycleScript(ctx, 'start')` |
| `Runner` ctor (Store, Cache, state machine, listeners) | 5 Context loaded | `new Runner(pipeline, ctx, opts)` |
| Run id minted, `RunContext` built | 6 Run lifecycle | `Runner.start()` → `createRunContext()` |
| `state.json` first write + `started` event | 7 Started | `persistState()` → `emitEvent('started')` |
| Source open / tool invoke / target write | 8 Working | `buildStream()`, `runToolItem()`, `writeTarget()` |
| Cache lookup, retry, error policy | 8 Working | `tryCacheGet()`, `withRetry()`, `writeDeadLetter()` |
| Terminal state + `done`/`failed` event | 9 Finish | `markRunDone()` / `failRun()` |
| `scripts.error` / `end` / `exit` hooks, logger flush | 10 Shutdown | tail of `runCommand()` |

\* Pipeline import happens **before** `loadGlobalContext` in `mt run` (and in `mt resume` it
happens *after*). Top-level code in a pipeline module therefore runs with **no** GlobalContext —
it must not assume the vault or `.env` exist yet. See §3.

---

## 2. Phase 1 — BOOTSTRAP

Process starts, `main()` slices `process.argv` and dispatches on the first arg.

- Core commands (`init`, `run`, `resume`, `ls`, `inspect`, `tool`) are statically imported.
- Heavy ones (`serve`, `router`, `install`, `vault`) are **lazy** `await import(...)` so
  `mt run` never pays for h3 / SQLite.
- Single-file `mt` binary (Bun `--compile`): before dispatch it installs its own pipeline loader via
  `setPipelineModuleLoader()`. Everything else uses plain dynamic `import()`.
- Fatal error in `main()` → `Fatal error: …`, exit 1.

Nothing is read from disk yet: no config, no env, no vault.

---

## 3. Phase 2 — INITIALIZATION (imports)

Two kinds of import happen here, and the order matters.

1. **Static module imports** of `run.ts`: `@mt/core`, and the side-effect import
   `import '@mt/waypoint'`, which calls `registry.registerSource/registerTarget(scheme, factory)` for
   `jsonl://`, `md://`, `http://`, `chapter://`, … After this, URI strings can be resolved.
2. **Pipeline module import** — `loadPipeline(file, name?)` → `importPipelineModule(abs)`:
   - uses the binary loader if installed, else `await import(path)`;
   - the module's top-level code **executes now** (plain `import`s, `console.log`, `definePipeline()` calls);
   - result must expose `default` (or `pipeline`, or `--pipeline <name>`) with a string `id`;
     otherwise `Invalid pipeline module: …`;
   - `definePipeline()` only *builds* a step list — no source opened, no tool invoked, no URI resolved.
   - load failures get hints (`nativeAddonHint`, `packageResolutionHint`) when they look like a native
     addon / unresolved package.

> **Gotcha:** in `mt run`, pipeline import precedes `loadGlobalContext`. Don't read `ctx.vault` or
> `ctx.env` at module top level; read them inside tools/`tap`/`flatMap` callbacks, which receive a
> context at run time.

---

## 3a. `mt explain` — read-only short path

`mt explain <pipeline.ts> [--pipeline <name>] [--json]` answers "what would this declaration do?"
without executing it. It is the only lifecycle entry point that stops before context construction.

1. **Bootstrap + initialization.** Same dispatch as `mt run`; `explain.ts` imports `@mt/waypoint`, so
   URI schemes and aliases can be resolved.
2. **Pipeline module import.** `loadRunnable(file, name?)` is the *same* selector `mt run` uses
   (named export → default process → default pipeline → implicit process). The module's top-level code
   **does execute** — imports, `console.log`, `definePipeline()` and any other side effects happen
   exactly as they would for a run.
3. **Config read only.** `readMtConfig(projectRoot)` reads `mt.json` (plus its `imports`) for
   `project.name`, `defaults`, `uris` aliases and `scripts.*`. **No** `GlobalContext` is built: no
   `loadEnv()`, no `loadVault()`, no secret-ref resolution, no vault or `.env` access.
4. **Static walk.** The command recursively walks `pipeline.steps`, expands URI aliases through the
   registry, merges each tool step's retry/`onError` with pipeline and project defaults, and records
   step-id, checkpoint-node and artifact-path patterns. It then renders Markdown or `--json`.

`mt explain` never starts a `Runner`, source (`start`/`resume`), tool (`invoke`), target
(`open`/`write`/`close`) or lifecycle hook. It writes no `.mt` state: there is **no run id, no
`.mt/runs/<runId>/` directory, no `state.json`, `context.json`, `events.jsonl`, `run.log`, `logs/`,
`dead-letter.jsonl`, `artifacts/` or cache entry**. The output describes the paths a later
`mt run` would create; it does not create them.

Consequences:

- The view is a declaration, not proof of runtime success: no source file/URI is opened, no tool is
  validated and no target is touched.
- Unresolvable aliases become warnings in the output rather than runtime errors.
- Top-level module code that reads `process.env`, opens files or calls APIs still runs on import.
  Keep pipeline modules side-effect-free outside `definePipeline()`.
- Import-time stdout is captured during the import and replayed on stderr, so the explanation itself
  (Markdown or one JSON document) is never mixed with module `console.log` output.
- Because no `GlobalContext` exists, `mt explain` cannot report resolved vault refs or actual `.env`
  values.

---

## 4. Phases 3–4 — ENVIRONMENT & CONTEXT PREPARED (`loadGlobalContext`)

One function, `loadGlobalContext(projectRoot)` in `core/src/config.ts`, shared by `mt run`,
`mt resume`, `mt install` and the backend start route. Steps in order:

1. **`readMtConfig(root)`** — read `mt.json`.
   Missing file → `DEFAULT_MT_CONFIG`. Malformed → throws.
   `imports: ["./mt.local.json", …]` are read next and **deep-merged over** the base file
   (objects merge key-by-key, everything else is replaced; later import wins; missing import skipped;
   cycles guarded by a `seen` set).
2. **Settings:** `settings = { ...config.settings }`, plus `settings.uris = config.uris`.
3. **`loadEnv(root, secrets.envFile ?? '.env')`** — parse the env file
   (`export` prefix, quotes, `#` comments). The result goes into `ctx.env`.
   `process.env` always wins and is **never written to**.
4. **Defaults eval/validation:**
   `resolveRetry()` (max / backoffMs / strategy / maxBackoffMs) and `resolveConcurrency()`
   (must be a positive integer, else `Invalid mt.json: defaults.concurrency …`). `onError` default applies.
5. **Build `GlobalContext`:** `{ project{name,root}, defaults, settings, env }`.
6. **`loadVault(root, process.env)`** → attached as a **non-enumerable** property `ctx.vault`
   (never in `JSON.stringify`, spreads, checkpoints, logs).

### Vault load detail

```mermaid
flowchart TD
  S[loadVault root, process.env] --> P{MT_VAULT set?}
  P -- yes --> F1[read that single file]
  P -- no --> F2["read ~/.mt/vault.json  (user, MT_HOME aware)"]
  F2 --> F3["read <dir>/.mt/vault.json for git top-level → run root<br/>(nearer wins)"]
  F3 --> M["Object.assign entries:<br/>project overrides user by entry name"]
  M --> C{"plaintext apiKey / apiKeys?"}
  F1 --> C
  C -- yes --> W["keep the raw entry, warn once<br/>(resolve that entry to fail loudly)"]
  W --> R
  C -- no --> R[resolveSecretRefs: for each entry apiKey / apiKeys]
  R --> V{value prefix?}
  V -- "vlt:name" --> V1[vlt CLI - MT_VLT]
  V -- "keepass:title|uuid" --> V2[KeePass .kdbx - MT_KEEPASS_*]
  V -- "secrets:name" --> V3["secrets store (default backend):<br/>master password (MT_SECRETS_PASSWORD*, else built-in default + one-time warning)<br/>→ scrypt unlock → keyring → decrypt secret with its own kid"]
  V1 & V2 & V3 --> OUT[in-memory Vault, resolved secrets never written back]
```

- **Plaintext keys are not passed through.** Any `apiKey`/`apiKeys[i]` without a `vlt:`, `keepass:` or
  `secrets:` prefix stays in the vault, and load reports one warning. Resolving that entry throws, and
  `mt vault add` / `saveVault` reject it. Errors name the entry and never the value.
- `secrets:` is the zero-config default: with no `MT_SECRETS_PASSWORD(_FILE)` the built-in public
  password is used and a one-time warning says the store is only obfuscated (fix: `mt vault secrets-rekey`).
  Each secret is AES-256-GCM encrypted under its own encryption key (`kid`) from the store's keyring.
- Missing vault file is fine (empty vault). A failing ref throws
  `Vault entry "<name>": …` — **names the entry, never the secret value**.
- Refs are resolved **eagerly at load** (phase 4), every run, even if no tool uses the vault.
- The vault *file* keeps the refs; resolved plaintext lives only in process memory.
- Vault is a plain data store here. Mapping an `llm.use: "vault://openrouter/gpt"` to a
  provider/baseUrl/key happens later, lazily, in phase 8 (see §7).

---

## 5. Phase 5 — CONTEXT LOADED (CLI-side wiring)

Back in `runCommand` after `loadGlobalContext`:

1. `new DuplexLogger(.mt/runs)` — console + file. Not bound to a run yet.
2. `logger.info("Starting pipeline …")`.
3. **`scripts.start` hook** — `runLifecycleScript(ctx, 'start')`:
   - re-reads `mt.json` (`readMtConfig`), looks up `scripts.start`; absent ⇒ no-op;
   - `importPipelineModule(script)` (same import rules as §3), expects a `definePipeline()` export;
   - runs it with **its own** `Runner` against the same `GlobalContext` ⇒ the hook is a full run
     with its own `runId`, `state.json`, `events.jsonl`;
   - an error here **fails the command** (nothing else started yet).
4. `new Runner(pipeline, ctx, { pipelineFile, pipelineName })` — constructor only wires:
   `Store(.mt)`, `Cache(.mt)`, `RunStateMachine` (`pending`), seeds `RunnerOptions.events` listeners,
   reads `settings.runner.persist.every` (default **50**). No I/O, no run id yet.
5. `process.on('SIGINT', …)` registered (→ pause path, §9).

Other hook points: `scripts.install` (`mt install` only), `scripts.resume` (`mt resume`, errors swallowed),
`scripts.stop`, `scripts.error`, `scripts.end`, `scripts.exit` — see §9–10.

---

## 6. Phases 6–7 — RUN/TOOL LIFECYCLE → STARTED / READY

`runner.start()`:

1. `runId = randomUUID()` (minted synchronously — the CLI binds its logger to
   `.mt/runs/<runId>/run.log` right after calling `start()`, before awaiting).
2. `stateMachine.transition('running')` (`pending → running`).
3. `createRunContext()` → `RunContext { runId, pipelineId, startedAt, global, checkpoint, logger, artifactsDir }`.
   Context chain is backrefs: `GlobalContext ← RunContext ← ToolContext/SourceContext/TargetContext`.
4. `persistState()` → atomic write (temp + rename) of `.mt/runs/<runId>/state.json`
   (state, checkpoint tree, `pipelineId`, `pipelineFile`, `pipelineName`).
5. `emitEvent('started')` — **READY**. File line first, listeners second (§8).

`resume(runId)` differs: reads `state.json` (rejects `done`, rejects `pipelineId` mismatch), resets the
state machine to the stored state, restores the checkpoint tree, `→ resumed → running`, emits `resumed`,
then executes from the first non-`done` node. No new run id, no `started` event.
In `mt resume` the pipeline file is taken from `state.json` unless passed explicitly.

### Run state machine

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> running: start()
  running --> checkpoint
  checkpoint --> running
  running --> paused: pause() / SIGINT
  checkpoint --> paused
  paused --> resumed: unpause() / resume()
  resumed --> running
  running --> done: markRunDone()
  checkpoint --> done
  running --> failed: failRun()
  checkpoint --> failed
  failed --> running: mt resume re-runs a failed run
  done --> [*]
```

`paused → done` is illegal; `markRunDone()` first unravels a late pause (`paused → resumed → running`)
so a finished run is never stranded in `paused`. `checkpoint` is a legal transition target, but the
current Runner never calls `transition('checkpoint')`; treat it as reserved, not an observed state.

---
