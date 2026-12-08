# CLI — distribution and commands

> Part of [the CLI steering doc](../cli.md).

## Distribution

- **npm**: `mt` package (`packages/mt`) ships the CLI as bin `mt` (Node >= 20; `.ts` pipelines need
  `NODE_OPTIONS='--import tsx'` or Node >= 22.18 type stripping).
- **Single-file binary** (Bun, no node/pnpm/node_modules): `pnpm build:bin` -> `packages/mt/dist/bin/mt`
  (92.4 MiB on linux-x64). Includes `mt serve` (h3 API + `bun:sqlite` + bundled admin UI).
  Pipelines are imported at runtime by Bun (TS works natively).

  ### Import matrix inside the binary

  | Import in a pipeline | Works | How |
  |---|---|---|
  | `mt`, `mt/tools`, `mt/waypoint` (+ legacy `@mt/core\|tools\|waypoint`) | yes | Bun runtime plugin `packages/mt/src/bundle.ts`; same module instances as the Runner |
  | `node:*` builtins | yes | Bun |
  | relative `./x`, `../lib/helper` (.ts/.js, extension optional) | yes | Bun resolver |
  | package in `node_modules` next to/above the pipeline, entry point `<pkg>/index.js` | yes | Bun resolver (no install step, no network) |
  | package whose `main`/`exports` point into a subdirectory (e.g. `lib/index.js`) | yes, for direct imports | the pipeline loader resolves the specifier per importer (`packages/mt/src/pipeline-loader.ts`) and rewrites it to an absolute path — Bun's compiled-binary resolver only finds `<pkg>/index.js` |
  | `zod` | yes | resolved per importer: the project's own copy wins, the bundled copy is the fallback |
  | native addons (`.node`, e.g. `better-sqlite3`, `sharp`) | no | Bun cannot load them; the failure carries an explicit hint ("not supported by the binary") |
  | any other npm package | only if installed next to/above the pipeline | not bundled; add it to the project |

  ### Cross-target matrix

  `bun scripts/build-bin.ts --all` builds every target; `bun scripts/build-bin.ts --target <t>` builds one.
  Building a foreign target downloads that Bun runtime once (needs network, then cached); the produced
  binary is offline. The smoke test runs against any binary: `scripts/smoke-bin.sh --bin <path>`.

  | Target | Binary | Builds | Runtime verified |
  |---|---|---|---|
  | `bun-linux-x64` | `dist/bin/mt` | yes | yes — host, `pnpm smoke:bin` |
  | `bun-linux-x64-musl` | `dist/bin/mt-linux-x64-musl` | yes | yes — alpine 3.20 container (`apk add libstdc++`), full smoke passes |
  | `bun-linux-arm64` | `dist/bin/mt-linux-arm64` | yes | yes — arm64v8/debian container under qemu-user |
  | `bun-linux-arm64-musl` | `dist/bin/mt-linux-arm64-musl` | yes | yes — alpine arm64 container under qemu-user |
  | `bun-darwin-x64` | `dist/bin/mt-darwin-x64` | yes | no macOS runner available |
  | `bun-darwin-arm64` | `dist/bin/mt-darwin-arm64` | yes | no macOS runner available |
  | `bun-windows-x64` | `dist/bin/mt-windows-x64.exe` | yes | no Windows runner available |

  The musl builds are dynamically linked against musl **and** `libstdc++`/`libgcc` (Bun 1.3.14 links
  them that way), so an alpine image needs `apk add libstdc++`; the glibc builds need their own libc.

  ### Size

  An empty `bun build --compile` program is 90.2 MiB — the Bun runtime is the floor, so the binary
  cannot get below ~90 MB without a different runtime. The app code adds ~2.2 MiB:

  | Binary | Size |
  |---|---|
  | `mt-linux-x64` | 92.4 MiB |
  | `mt-linux-x64-musl` | 89.1 MiB |
  | `mt-linux-arm64` | 91.5 MiB |
  | `mt-darwin-arm64` | 62.7 MiB |
  | `mt-windows-x64.exe` | 96.1 MiB |

  `--minify` is on (saves 1.3 MB). `tiktoken` is replaced by the pure-JS `gpt-tokenizer` in the binary
  (`packages/mt/scripts/tiktoken-shim.ts`): Bun's bundler mis-compiles tiktoken's WebAssembly module,
  so the token counter traps without the shim.

## Commands

| Command | File | Description |
|---|---|---|
| `mt init` | `init.ts` | Scaffold `.mt/`, `mt.json` in a consumer project; keeps `.gitignore` covered |
| `mt run <pipeline.ts> [--pipeline <name>] [--remote [url]] [--on <worker>] [--tags a,b] [--token-ref <ENV_OR_REF>] [--json\|--jsonl]` | `run.ts` | Execute the default process, an implicit process of all exported pipelines, or one named export (pipeline or process); build GlobalContext, start one Runner per pipeline. Runs the `scripts.start` hook before and `scripts.end` hook after (success or failure); `scripts.error` on failure, `scripts.stop` on SIGINT pause, `scripts.exit` before process exit. `--remote` pushes, starts, streams, and pulls on a remote `mt serve` (URL defaults to `mt.json remote.url`); `--on` / `--tags` route the run to a registered `mt worker` and follow its mirrored events. `--json`/`--jsonl` switch console, `run.log` and `logs/<stepId>.log` to JSONL |
| `mt explain <pipeline.ts> [--pipeline <name>] [--json]` | `explain.ts` | Import the same runnable `mt run` would use, then describe its declared dataflow, per-step effective retry/onError policy (pipeline/step values win over project fallbacks), nested fork/subflow/batch scopes, lifecycle hooks, events, checkpoint nodes and log paths. The module is imported (top-level code runs), but no `GlobalContext`/`.env`/vault is loaded and no Runner/source/tool/target/hook starts; writes no `.mt` state. Markdown by default; `--json` for agents/tools |
| `mt install` | `install.ts` | Run the `scripts.install` lifecycle hook pipeline from mt.json (one-time project setup) |
| `mt resume <runId> [pipeline.ts] [--remote [url]] [--token-ref <ENV_OR_REF>] [--json\|--jsonl]` | `resume.ts` | Load `state.json` (checkpoint tree + source cursors) and resume from the first non-done node; pipeline file/id come from `state.json` (file arg overrides the file); runs `scripts.resume` before resuming. Only an individual pipeline can be resumed — never a process as a whole. `--remote` re-attaches to the remote stream (unpauses a live paused run); `--json`/`--jsonl` switch console, `run.log` and `logs/<stepId>.log` to JSONL |
| `mt ls runs` | `list.ts` | List all runs with state/timing summary |
| `mt inspect <runId> [--events <n>] [--steps <n>]` | `inspect.ts` | Show checkpoint tree, run metadata, the last `events.jsonl` lines (default 20, `--events`), the tail of every `logs/<stepId>.log` (default 5 lines, `--steps`), and the dead-letter queue (count + last 3 dropped envelopes) — a run that ends DONE after the `dead-letter` policy dropped items must not look fully successful. Failed steps print first with their last error line. A legacy run with only `run.log` keeps the old last-five-lines summary |
| `mt info [--json] [--runs <n>]` | `info.ts` | Read-only project/state report: effective `mt.json` (`imports` deep-merged, then merged over `DEFAULT_MT_CONFIG`) with credential-looking values masked, `.mt` size/run/slow-step summary, and runtime/secrets-presence booleans. No pipeline import, Runner/source/tool/target/hook, run id or `.mt` write; `--json` for agents, `--runs` limits the run list |
| `mt tool <name> [--pipeline <file>]` | `tool.ts` | Invoke a tool standalone (JSON exchange on stdin/stdout (`id`/`variables` optional, normalized by `toExchange`)); the tool is found by scanning the tool steps of the pipelines declared in `mt.json` (`discoverPipelines` + `importPipelineModule`, see `utils/find-tool.ts`), `--pipeline` restricts the search to one file. Unknown name lists the available tools; a TTY stdin prints a usage hint instead of hanging |
| `mt tools list [--json] [--pipeline <file>]` | `tools.ts` | Catalogue of the callable tools: the `@mt/tools` built-ins (lazy import; a missing package only warns on stderr) plus every tool used by the pipelines declared in `mt.json` (`listToolMatches`; `--pipeline` restricts the scan to one file). One row per tool name with `source` (`builtin` or the declaring pipeline id), `usedBy` pipeline ids, `category` (from the `category([...])` annotation), `description` (from `tool()`, falling back to `description`), and `args` (declared `ToolArg[]` or null); Markdown table by default, `{ schemaVersion: 1, tools: [...] }` with `--json` |
| `mt tools call <name> [--info] [--pipeline <file>] [--item <string\|json>] [--meta <json>] [--var k=v]... [--json]` | `tools.ts` | Invoke one tool standalone or inspect its arguments: pipeline-declared tools first (`findTool`; ambiguity is an error, `--pipeline` disambiguates), then the `@mt/tools` built-ins. `--info` resolves the tool, prints a human-readable help block (metadata, cacheable/idempotent flags, and declared args table) and exits 0 without reading stdin or invoking. For invocation, a piped stdin is the JSON exchange; otherwise the flags build it (`--item` parsed as JSON when it parses, else a raw string; `--meta` a JSON object merged over the envelope meta; each repeatable `--var k=v` goes through `withVariable`). Without stdin and `--item` it prints usage. Default output is the resulting `item` (raw for a string, JSON otherwise), `--json` prints the whole Exchange; logs stay on stderr |
| `mt worker --main <url> [--token-ref <ENV_OR_REF>] [--name N] [--tag a,b] [--max-runs N] [--allow-pipeline GLOB]` | `worker.ts` | Dial out to a main `mt serve`: register, pull the project into `.mt/worker/<mainId>/`, hold the signal SSE channel, spawn one child `mt run` per `run`, report events, drain then exit 0. `--max-runs` default 1; `--allow-pipeline` default `pipelines/**` |
| `mt serve [--port N\|0] [--host H] [--no-router] [--token-ref <ENV_OR_REF>] [--detach]` | `serve.ts` | Start admin API + UI (`@mt/webui/standalone`) with the router API built in on the same port (T197; `--no-router` opts out); `--detach` re-execs self in background (`.mt/backend/{pid,server.log}`); port 0 = random free port |
| `mt remote sync [--push\|--pull] [--dry-run] [--prune] [--force] [--watch] [--url <url>] [--token-ref <ENV_OR_REF>] [--run <runId>] [--allow-version-mismatch]` | `remote.ts` | Content-addressed project sync with a remote `mt serve`: push the source scope to `<remote>/.mt/remote/<projectId>/`, or pull target outputs + `.mt/runs/<runId>/` back; `--watch` debounces local edits 300 ms; state in `.mt/remote/<projectId>.sync.json`; both-changed refuses unless `--force` |
| `mt router [--port N\|0] [--host H] [--mock] [--log-dir D] [-d\|--detach]` | `router.ts` | Start the keyless LLM gateway standalone, API-only — no UI (T197; also built into `mt serve`) (`@mt/router/standalone`); no `--token` flag — the token is `MT_ROUTER_TOKEN`; `--detach` re-execs self in background (`.mt/router/{pid,server.log}`) |
| `mt skill [--out <f>] [--install [dir]] [--target claude\|codex\|opencode\|agents] [--force] [--path]` | `skill.ts` | Print the agent skill (`docs/SKILL.md`, bundled at build time via `src/generated/skill-content.ts`, generated by `scripts/gen-skill.mjs`) to stdout; `--out` atomic write (no overwrite without `--force`); `--install` writes `<dir>/SKILL.md` (default `.agent/skills/mt`; presets `.claude/.codex/.opencode/.agent` + `/skills/mt`); notices on stderr; drift test in `tests/commands/skill.test.ts` |
| `mt agent [-p <text>] [--mode assist\|book] [--model <id>] [--cwd <dir>] [--json]` | `agent.ts` | One-shot (`-p`) or REPL turns over an `@mt/core` `AgentRuntime` (headless Pi session + `mt_*` custom tools). Endpoint from vault entry `agent` (`MT_AGENT_VAULT`), model `--model` > `MT_AGENT_MODEL`/`MT_LLM_MODEL` > entry default. `book` mode (`noTools: 'builtin'`) keeps only the mt tools. stdout = assistant text or `--json` event stream; stderr = log lines; exit 1 on failure/abort. Pi is optional and never bundled in the binary ([core.md](../core.md#agent-layer-t391), [plans/pi-agent-integration.md](../../plans/pi-agent-integration.md)) |
| `mt vault <sub>` | `vault.ts` | Manage the vault: `list`, `show`, `add`, `rm`, `path`, `init`, `vlt-install`, `vlt-status`, `keepass-init`, `keepass-add`, `keepass-list`, `keepass-status`, `secrets-init`, `secrets-add`, `secrets-list`, `secrets-status`, `secrets-rekey`, `secrets-rotate`, `secrets-keyring`, `master-key` (secrets masked unless `--reveal`) |
| `mt mcp` | `mcp.ts` | Start the MCP server over stdio (`@mt/mcp/server`, lazy-imported): line-delimited JSON-RPC 2.0 on stdin/stdout — `initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`; stdout carries the protocol only, notices go to stderr. The project root is `MT_PROJECT_ROOT` or the cwd; `agent_init` / `agent_prompt` expose the mt agent to the client ([mcp.md](../mcp.md)) |
