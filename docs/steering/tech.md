# Tech Stack & Code Style

← [Architecture](../guiding/architecture.md)

## Runtime & Toolchain

| Layer | Technology |
|---|---|
| Language | TypeScript 5, strict mode, `noUncheckedIndexedAccess: true` |
| Runtime | Node.js (engine); pipelines loaded via `tsx` / `jiti` — no consumer build step |
| Distribution | `mt` npm package (library + CLI, `packages/mt`) and a single-file Bun binary (`bun build --compile`, Bun >= 1.3) |
| Monorepo | pnpm workspaces + Turborepo |
| Lint / Format | **Biome only** — no ESLint, no Prettier |
| Test runner | **Vitest** — test files co-located in `src/` with `.test.ts` suffix |
| Server framework | router: Nuxt / Nitro; backend: h3 handlers, run via plain h3 + `node:http` (`mt serve`, Bun binary) or Nitro (dev) |
| Frontend | Vue 3 + Tailwind CSS + Vite |
| DB | SQLite (backend only, v1: indicator): `bun:sqlite` in Bun/binary, `better-sqlite3` on Node |

## Biome Config (biome.json)

- 2-space indent
- single quotes
- no semicolons
- trailing commas where valid
- `printWidth: 100`
- `noExplicitAny` = **error**
- `noNonNullAssertion` = **error**

Run `pnpm lint` to check, `pnpm format` to auto-fix.

## TypeScript Rules

- `strict: true`, `noUncheckedIndexedAccess: true` in `tsconfig.base.json`
- Use `interface` for public API shapes; `type` for internal unions
- `import type { … }` for type-only imports
- No `any` — use `unknown` with narrowing
- No `// @ts-ignore` without a documented reason
- `readonly` on interface properties that must not mutate
- Async functions return `Promise<T>` explicitly

## Naming Conventions

| Entity | Convention |
|---|---|
| Files | `kebab-case.ts` |
| Types / Interfaces | `PascalCase` |
| DSL builders | `define*` prefix (`definePipeline`, `defineProcess`, `defineTool`, `defineSource`, `defineTarget`, `defineWaypoint`) |
| Functions | `camelCase` |
| Error types | `PascalCase` + `Error` suffix |
| CLI commands | lowercase verbs (`run`, `resume`, `ls runs`) |
| Commits | Conventional commits: `type(scope): description` |

## Testing

- Test files: `src/**/*.test.ts` (co-located, not in a separate `tests/` folder)
- Use `describe` / `it` blocks — never bare `test`
- Test names describe behaviour in business terms
- Integration tests use temp dirs (`os.tmpdir()`) for isolation
- Architecture tests live in `tests/` inside each package (`.arch.test.ts` suffix)
- Package typecheck covers `tests/`: every package `tsconfig.json` lists it, so `tsc --noEmit` sees
  test type errors (guarded by `scripts/package-typecheck-scope.test.ts`; build configs still emit `src` only)
- Vitest never watches: scripts call `vitest run`, configs pin `watch: false` + `bail: 1`
  (first failure stops the run). Guarded by `scripts/vitest-run-mode.test.ts` (part of `pnpm test`)
- Every vitest config spreads `resourceCaps` (`vitest.shared.ts`): forks pool capped at `VITEST_MAX_WORKERS` (default 2);
  heavy runs go through `scripts/heavy-run.sh` (`pnpm test:heavy`, `pnpm build:heavy`), and the
  `scripts/merge-worktree.sh` guardrails use those heavy variants, plus the `pnpm lint:size` file-size
  gate, see AGENTS.md "Concurrency & load"
- Opt-in gates keep their own vitest config and stay out of `pnpm test`: `test:gpu` (real ollama) and
  `test:chrome` (real Chrome, `packages/chrome/tests-e2e/`). The chrome suite skips **loudly** — it
  prints every missing requirement (`MT_CHROME_PATH`, `playwright-core`, built `dist/`) instead of
  passing silently

## Import Layer Rules (enforced)

```text
cli/ → core/, waypoint/ (URI registration side effect), filters/ (builtin registration side effect),
       webui/standalone (lazy, only for `mt serve`)
webui/ → core/, router/standalone (only; router mounted for `mt serve`)
mcp/ → core/           (only)
components/ → webui API (HTTP only, no direct TS imports)
router/ → standalone   (no @mt/* imports or deps)
extensions → HTTP or MCP (never direct imports)
mt/ → umbrella package (core, tools, waypoint, filters, cli, webui, router)
```

Enforced by architecture tests: `packages/{cli,webui,router,mcp}/tests/layers.arch.test.ts`.

## Common Commands

```bash
pnpm install            # Install all deps
pnpm build              # Build all packages (Turborepo)
pnpm lint               # Every gate, no short-circuit: Biome + docs md/mermaid gate (`pnpm lint:md`)
                        #   + file-size gates (`pnpm lint:size`) + ownership + no-watch gate
                        #   (`pnpm lint:vue-watch`). `scripts/lint-gates.ts` flattens `pnpm lint:chain`
                        #   into its leaf commands, runs all of them, prints per-gate ok/FAIL plus a
                        #   final `RESULT=GREEN|RED` line, and exits 1 only after reporting every
                        #   failure — an early red never hides a later gate (T492)
pnpm lint:chain         # The raw `&&` chain `pnpm lint` is derived from; gate list lives here, so
                        #   adding a gate needs no change to the runner (stops at the first failure)
pnpm lint:md            # Markdown gate: docs correctness rules (.markdownlint-cli2.jsonc),
                        # sample runner reports (.markdownlint-cli2.reports.jsonc, MD013 on),
                        # mermaid render check (scripts/lint-mermaid.ts, renders every ```mermaid block)
pnpm lint:size          # file-size gate (scripts/lint-file-size.ts), both kinds:
                        #   md warn >150 / error >300 — same scope as lint:md; excludes docs/SKILL.md
                        #     (single-file mt skill payload), docs/kanban.md (machine-mutated),
                        #     docs/ideas|plans|features|superpowers, *.ignore.md
                        #   ts warn >300 / error >600 — tracked .ts/.tsx under packages/, scripts/, samples/
                        #     (src AND tests); excludes *.d.ts, **/generated/**, **/dist/**,
                        #     samples/**/runs|out
                        # oversized file = original path becomes a barrel + same-named dir of focused modules
pnpm lint:size:ts       # ts size gate only (`--kind ts`)
pnpm lint:vue-watch     # no-watch gate (scripts/lint-no-vue-watch.ts), strict — no baseline:
                        #   every Vue `watch`/`watchEffect` call in packages/components/src needs a
                        #   `// vue-watch-allow: <reason>` pragma on the same or previous line (reason
                        #   >= 8 non-space chars); an unmarked call fails, an unused pragma warns
pnpm lint:bundle        # bundle-freshness gate (scripts/check-components-bundle.ts): compares the
                        #   newest non-test file under packages/components/src with
                        #   packages/components/dist/index.html, prints the build age, and warns only
                        #   (exit 0); `pnpm lint:bundle:strict` fails on a stale bundle
pnpm format             # Biome auto-fix
pnpm typecheck          # install preflight (`pnpm check:install`: lockfile vs
                        # node_modules/.pnpm/lock.yaml) + tsc across workspace + `pnpm typecheck:samples`
pnpm check:install      # fail fast when node_modules is stale/missing after merging dep changes: prints
                        # `node_modules is stale — run pnpm install`, exit 1 (first step of `pnpm typecheck`/`ci:local`)
pnpm typecheck:samples  # tsc for every `samples/*` module (pipelines, lib, scripts, tests) via
                        # samples/tsconfig.base.json — strict + noUncheckedIndexedAccess, no emit
pnpm test               # All tests (Vitest)
pnpm test --filter=@mt/core          # Single package
pnpm --filter=@mt/tools exec vitest run src/verification/stage-chain.test.ts  # Single file
pnpm test:gpu         # GPU IT tests (real ollama at MT_OLLAMA_URL), never part of `pnpm test`
pnpm test:chrome      # Chrome extension e2e (UC042/UC043): builds dist/, drives a real Chrome over
                      #   CDP with Extensions.loadUnpacked; opt-in, loud skip when no browser
pnpm dev --filter=@mt/core           # Watch mode
pnpm ci:check           # wrkflw validate only (fast loop when editing workflows)
pnpm ci:local           # pre-merge gate: lint (md + ts size + bundle freshness strict) + typecheck + wrkflw guard (validate + Docker jobs)
pnpm build:bin          # Single-file binary (incl. `mt serve` + UI) -> packages/mt/dist/bin/mt (needs bun)
pnpm smoke:bin          # Build binary + smoke test: run/imports/serve/SSE/UI (no node_modules, no node on PATH)
bun packages/mt/scripts/build-bin.ts --target bun-linux-arm64   # cross build -> dist/bin/mt-linux-arm64
```

## CI, Release, Docker

- `.github/workflows/ci.yml` (push to `main` + PRs): lint, typecheck (workspace **and** `samples/*`), test, binary build + `smoke:bin`, `skill-drift`
  (`node packages/cli/scripts/gen-skill.mjs --check`), shellcheck (`docs/install.sh`, `docker/entrypoint.sh`),
  hadolint + image build (`MT_SOURCE=local`, no push). `pnpm test` never runs GPU tests (`test:gpu` is a separate
  vitest config); GPU gate stays manual before FF-merge. Shared setup: `.github/actions/setup`.
- `.github/workflows/release.yml` (tag `vX.Y.Z` = `packages/mt/package.json` version): smoke host binary, cross-build
  `linux-{x64,arm64}[-musl]` + `darwin-{x64,arm64}`, `SHA256SUMS`, GitHub Release, push
  `ghcr.io/gleb619/machinum-pipeline` (`X.Y.Z`, `X.Y`, `latest`; amd64+arm64). Only `GITHUB_TOKEN`; third-party actions pinned by SHA.
- `Dockerfile` (BuildKit): binary from GitHub Release (`--build-arg MT_VERSION=x.y.z`, sha256-verified) or
  `MT_SOURCE=local` (copies `packages/mt/dist/bin/mt`). No npm-registry mode: `mt` is unscoped (GitHub Packages needs a scope).
  Entry `mt-entrypoint` (`docker/entrypoint.sh`) generates `$MT_HOME/master.key` on first run; never bake keys in.
- `docs/install.sh`: POSIX sh, shellcheck-clean, no sudo. Test hooks: `MT_INSTALL_FROM_LOCAL`, `MT_INSTALL_SKIP_PULL`.
  Human docs: [guiding/installation.md](../guiding/installation.md).

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `OPENROUTER_API_KEYS` | — | Comma-separated keys; pool rotates round-robin |
| `MT_HOME` | `~/.mt` | Global state directory (router logs, etc.) |
| `MT_ROUTER_URL` | `http://localhost:7777` | OpenRouter proxy URL |
| `MT_ROUTER_HOST` | `localhost` | Router bind host; a non-loopback host requires `MT_ROUTER_TOKEN` ([router.md](router.md)) |
| `MT_ROUTER_TOKEN` | — | Bearer token for the router `/api/*` routes (except `GET /api/health`); also the only credential of the tools provider `router` |
| `MT_ROUTER_VAULT` | `true` | Load router upstreams/keys from the vault file(s); `false` disables ([router.md](router.md)) |
| `MT_SERVE_TOKEN` | — | Bearer token for `mt serve` `/api/*` routes (except `GET /api/health`); a non-loopback `--host` requires it. Plaintext or a secret ref (`env:`/`vlt:`/`keepass:`/`secrets:`); `mt.json -> serve.tokenRef` is the ref-only fallback ([webui.md](webui.md#auth-t202)) |
| `MT_LIVE_WATCH_MS` | `1000` | Live feed (`/api/live/*`): run-snapshot ticker cadence per serve root; publishes topic `runs` only on change ([live.md](webui/live.md)) |
| `MT_LIVE_SSE_HEARTBEAT_MS` | `15000` | Live feed: SSE heartbeat-comment interval on `GET /api/live/events`, keeps buffering/idle proxy tiers from closing the stream ([live.md](webui/live.md)) |
| `MT_LIVE_POLL_WAIT_MS` | `25000` | Live feed: longest `GET /api/live/poll?wait=` may hold a request open; also the ceiling of a client's `wait` ([live.md](webui/live.md)) |
| `MT_WORKER_MAIN_TOKEN` | — | Worker child: bearer token for posting run events to the main `mt serve`; set by `mt worker` from `--token-ref`, never argv |
| `MT_WORKER_TTL_MS` | `60000` | Worker registry heartbeat TTL on main; an older worker becomes `lost` and its runs `paused` |
| `MT_WORKER_SIGNAL_HEARTBEAT_MS` | `25000` | SSE heartbeat-comment interval on `GET /api/workers/:id/signals` |
| `MT_AGENT_WEB` | on | `/api/agent/*` on the admin server is enabled by default; only `0`/`false` turns it off (every agent route then returns 403). `1`/`true` stays accepted. The docker compose dev stack (`mt-web`) passes `${MT_AGENT_WEB:-1}` and seeds the `agent` vault entry ([webui.md](webui.md#agent-api-t394)) |
| `MT_AGENT_IDLE_MS` | `600000` | In-memory agent session idle budget; an unused session disposes its runtime ([webui.md](webui.md#agent-api-t394)) |
| `MT_AGENT_SSE_HEARTBEAT_MS` | `25000` | SSE heartbeat-comment interval on `GET /api/agent/sessions/:id/events` |
| `MT_UI_HMR` | — | Dev UI only: `off` disables Vite HMR and drops the injected `/@vite/client` script, so the browser makes no WebSocket attempt; ignored by `vite build` |
| `MT_UI_HMR_PATH` | — | Dev UI only: HMR WebSocket path, e.g. `/mt/` behind the tunnelstack gateway; ignored by `vite build` |
| `MT_UI_HMR_CLIENT_PORT` | Vite's port | Dev UI only: public port the HMR client dials through a tunnel (e.g. `443`); ignored by `vite build` |
| `MT_UI_HMR_PROTOCOL` | Vite's protocol | Dev UI only: HMR client protocol `ws` \| `wss` for a TLS tunnel; ignored by `vite build` |
| `MT_CLIENT_BUDGET` | — | Router: daily USD budget per `X-MT-Client` id; unset/0 = off (global `MT_DAILY_BUDGET` still applies) |
| `MT_CLIENT_ID` | — | Tools: sent as `X-MT-Client` on router-provider requests (per-client budget key); not a secret |
| `MT_LLM_PROVIDER` | `router` | `router` \| `openrouter` \| `openai` \| `ollama` \| `anthropic` \| `custom` |
| `MT_LLM_USE` | — | Vault ref `vault://<entry>[/<model>]` \| `@vault/<entry>[/<model>]`; expands to provider/baseUrl/keys/headers/model (same as mt.json `settings.llm.use`, which wins). See [vault.md](../guiding/vault.md) |
| `MT_LLM_MODEL` | provider default | Default model id |
| `MT_LLM_BASE_URL` | provider default | API base URL (required for `custom`) |
| `MT_LLM_API_KEY` | — | API key for any provider (wins over provider-specific vars) |
| `MT_OLLAMA_URL` | `http://localhost:11434/v1` (`ollamaTool` preset) | Ollama endpoint (set to your remote GPU server, e.g. `http://<gpu-host>:<port>/v1`); provider `ollama` only, beats the generic `MT_LLM_BASE_URL` |
| `MT_OLLAMA_MODEL` | `gemma4:latest` (`ollamaTool` preset) | Ollama model id; provider `ollama` only, beats the generic `MT_LLM_MODEL` |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | — | Provider keys |
| `MT_LLM_TIMEOUT_MS` | `120000` | Per-call timeout |
| `MT_LLM_TRANSPORT` | `sdk` when the provider SDK is installed, else `fetch` | `sdk` \| `fetch`; the keyless `router` and `ollama` providers always use `fetch` |
| `MT_LLM_CACHE` | `false` | Cache LLM responses in `.mt/cache` |
| `MT_QUOTA_GUARD` | on | Pre-flight `GET /api/v1/key` check before an `openrouter-free` / `openrouter-pool` run; `0` / `false` / `no` / `off` disables it |
| `MT_QUOTA_EXPECTED_REQUESTS` | `1` | Requests the remaining run will send (e.g. chapters x requests per chapter); the guard refuses when the key pool cannot cover it; `0` disables the guard |
| `MT_SCORED` | `false` | `1` runs every block prompt against the scored candidates (`createChapterBodyTranslator` block path) and keeps the winner; per-line mode stays single-call. Each call also appends a `.mt/scored-candidates.jsonl` line (prompt + every reply) for the offline preference-pair export |
| `MT_SCORED_MAX_CANDIDATES` | `2` | Scored fan-out width, hard cap `3` |
| `MT_SCORED_MIN_GAP` | `0.05` | Score gap below which the winner is a coin flip; the first candidate is kept and `gapTooSmall` is recorded |
| `MT_SCORED_TIMEOUT_MS` | stage timeout | Per-candidate deadline for one scored request (defaults to the resolved LLM timeout) |
| `MT_CANDIDATES_JSON` | — | Full-JSON override of `settings."llm.candidates.<stage>"` (`{"translate": [{"tool": "router", "model": "x:free", "use": "vault://..."}]}`); references only, no keys |
| `MT_TRANSLATE_TERMS` | `true` | Translation prompts ask for the trailing `<terms>[...]</terms>` term report. `off` (case-insensitive) drops that request from every translation prompt: per-line, block, glossary title, and batch title. Unset, empty and unknown values mean on |
| `MT_PROMPT_<NAME>` | built-in | Prompt override, inline text or `@path/to/file.md` (`translate.system` -> `MT_PROMPT_TRANSLATE_SYSTEM`) |
| `MT_CONTEXT_MAX_TOKENS` / `MT_CONTEXT_LIMIT` / `MT_CONTEXT_RESERVE` | — | Context-window budget (input tokens / model window / output reserve) |
| `MT_CONTEXT_STRATEGIES` | `dropOldest,truncateLines` | Comma-separated shrink strategies |
| `MT_CONTEXT_LAST_MESSAGE` | `off` | Oversize final user message: `off` \| `truncate` (head+tail with elision) \| `summarize` (LLM) \| `error` |
| `MT_CONTEXT_AUTO_LIMIT` | `true` | Derive the budget from the known model context window |
| `MT_CONTEXT_LIMITS` | — | JSON map `{"glob-or-prefix": tokens}` extending the built-in model context-limit table |
| `MT_BATCH_SIZE` | `5` (`DEFAULT_BATCH_SIZE`) | Default package size for a bare `.subflow('batch://', pipe)`; process.env > mt.json env > `defineProcess().config({ env })`; explicit `?size=` wins; invalid values throw |
| `MT_CHUNK_SIZE` | `6000` | Default chunk size in tokens for the `chunkSplit` tool (below mt.json `settings.chunkSize` and per-envelope `meta.chunkSize` / tool option) |
| `MT_LT_URL` | `http://127.0.0.1:8010` | LanguageTool server base URL (loopback only — manuscripts never leave the host) |
| `MT_LT_LANGUAGE` | `en-US` | LanguageTool language code (`auto` accepted by the server) |
| `MT_LT_LEVEL` | `picky` | LanguageTool checking level: `default` \| `picky` |
| `MT_LT_MAX_CHARS` | `15000` | Max characters per `/v2/check` request (chunk size) |
| `MT_LT_CHUNK_OVERLAP` | `300` | Characters shared by two consecutive chunks |
| `MT_LT_TIMEOUT_MS` | `120000` | Per-request timeout |
| `MT_LT_CONCURRENCY` | `1` | Parallel `/v2/check` requests |
| `MT_LT_IMAGE` | `docker.io/erikvl87/languagetool:6.5` | Pinned image written to the compose file by `languagetool-install` |
| `MT_LT_DISABLED_RULES` | — | Comma list of LanguageTool rule ids to disable |
| `MT_LT_DISABLED_CATEGORIES` | — | Comma list of LanguageTool category ids to disable |
| `MT_CHROME_PATH` | auto-detected system Chrome | Chrome executable used by the `browser-translate` tool |
| `MT_BROWSER_TRANSLATE_URL` | — | Remote `browser-translate` worker base URL; when set, `browserTranslate` uses the remote engine (`http://127.0.0.1:8787` through an SSH tunnel is typical) |
| `MT_BROWSER_TRANSLATE_TOKEN` | — | Bearer token for the remote browser-translate worker; also the default worker token |
| `MT_CONST_<NAME>` | built-in constant | Tunable-constant override (`NAME` = a core constant export name, e.g. `MT_CONST_DEFAULT_CHUNK_TARGET`). Chain: per-call `constants` variable > mt.json `settings.constants.<NAME>` > this env var > the constant; invalid values throw citing the source (`resolve-constants.ts`) |
| `MT_LOG_LEVEL` | `info` | Logging verbosity |
| `MT_METRICS` | `true` | Run metrics (`@mt/core`): `false` disables recording entirely — no DB file is created |
| `MT_METRICS_DB` | `<projectRoot>/.mt/metrics.db` | SQLite metrics DB path (WAL mode); see [core.md](core/engine.md#metricsts--metrics-storets--run-metrics-sqlite-wal) |
| `MT_METRICS_SINKS` | — | Comma list of metrics exporters (`prometheus`, `otel`, `sentry`, `langfuse`); see [integrations.md](integrations.md) |
| `MT_METRICS_PROMETHEUS_*` | pull `127.0.0.1:9465/metrics` | `MODE` (`pull`/`push`), `HOST`, `PORT`, `PATH`, `PUSHGATEWAY`, `JOB` |
| `MT_METRICS_OTEL_*` | `http://127.0.0.1:4318` | `ENDPOINT`, `SERVICE`, `HEADERS` (`k=v,k2=v2`), `BATCH_SIZE`, `FLUSH_MS` |
| `MT_METRICS_SENTRY_*` | — | `DSN` (required), `ENVIRONMENT`, `RELEASE`, `BREADCRUMBS` (default 100) |
| `MT_METRICS_LANGFUSE_*` | `https://cloud.langfuse.com` | `URL`, `PUBLIC_KEY`, `SECRET_KEY` (both required), `BATCH_SIZE` |
| `MT_DEBUG` | `false` | Verbose checkpoint debug output |
| `MT_VAULT` | — | Path to a single vault file; when set, user/project vaults are ignored ([vault.md](../guiding/vault.md)) |
| `MT_VLT` | `true` | Vault `vlt:<name>` secret refs: `false` disables vlt resolution entirely ([vault.md](../guiding/vault.md)) |
| `MT_VLT_SKIP_VERIFY` | `false` | `mt vault vlt-install`: skip the release-archive sha256 checksum verification (warned; not recommended) |
| `VLT_CONFIG_PATH` | `~/.vlt.toml` | vlt config file location (vlt itself also reads this) |
| `MT_KEEPASS` | `true` | Vault `keepass:<title\|uuid>` secret refs: `false` disables resolution entirely ([vault.md](../guiding/vault.md)) |
| `MT_KEEPASS_PATH` | `$MT_HOME\|~/.mt/secrets.kdbx` | KeePass database path ([vault.md](../guiding/vault.md)) |
| `MT_KEEPASS_PASSWORD` | — | KeePass master password (CI; interactive commands prompt instead) |
| `MT_KEEPASS_PASSWORD_FILE` | — | File containing the master password (one trailing newline stripped) |
| `MT_KEEPASS_KEY_FILE` | — | Optional KeePass key file |
| `MT_SECRETS` | `true` | Vault `secrets:<name>` secret refs: `false` disables resolution entirely ([vault.md](../guiding/vault.md)) |
| `MT_SECRETS_PATH` | `$MT_HOME\|~/.mt/secrets.json` | Encrypted secrets store path ([vault.md](../guiding/vault.md)) |
| `MT_SECRETS_PASSWORD` | — | Secrets store master password (CI; interactive commands prompt instead) |
| `MT_SECRETS_PASSWORD_FILE` | — | File containing the master password (one trailing newline stripped) |

LLM precedence tables: [tools.md](tools/llm-toolkit.md#llm-toolkit). Secrets loaded from `.env` via `mt.json → secrets.envFile`.

Vault ref resolution has two modes. Validation commands (`mt vault …`, explicit
`loadVault(..., { resolveRefs: true })`) are **strict**: the first unresolvable ref throws naming the entry
(never the value). Context loading (`loadGlobalContext`, i.e. every run/start) is **lenient**: a failing entry
logs one `<ts> [WARN] Vault entry <name> is not resolved: <message>` line to stderr and keeps its raw
`apiKey`/`apiKeys` refs, so an unused broken secret cannot block a run — the entry fails only when a pipeline
actually uses it (`onResolveError` in `LoadVaultOptions`).
