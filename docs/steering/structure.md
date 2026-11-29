# Project Structure

← [Architecture](../guiding/architecture.md)

## Workspace Layout

```text
machinum-pipeline/
├── packages/
│   ├── core/        @mt/core    — types, DSL, engine, URI registry, built-in Sources/Targets
│   ├── cli/         @mt/cli     — `mt` binary; pipeline loader, all CLI commands
│   ├── tools/       @mt/tools   — chapter processing tools (validator, splitter, translator, …)
│   ├── waypoint/    @mt/waypoint — Source/Target implementations; URI scheme registrations (side-effects)
│   ├── filters/     @mt/filters  — builtin `filter://` implementations; registration side-effect
│   ├── plugins/     @mt/plugins  — optional vault secret backends (`vlt:`, `keepass:`); registration side-effect
│   ├── common/      @mt/common   — pure helpers shared by @mt/filters and @mt/tools
│   ├── mt/          mt          — publishable umbrella: `import … from 'mt'`, `mt/tools`, `mt/waypoint`, `mt/filters`, `mt/plugins`; bin `mt`; Bun binary build
│   ├── router/      @mt/router  — standalone Nuxt: OpenRouter proxy, key pool, cost tracking
│   ├── webui/       @mt/webui   — admin API (h3), SSE, SQLite indicator; Nitro for dev
│   ├── components/  @mt/components — Vue 3 + Tailwind admin UI (bundled into webui; also built as a VS Code webview bundle — [layout.md](layout.md) §11)
│   ├── tui/         @mt/tui     — terminal UI skeleton (HTTP-only client of `mt serve`; layout contract in [layout.md](layout.md))
│   ├── mcp/         @mt/mcp    — MCP server over stdio
│   ├── plugins/     @mt/plugins — optional `vlt:`/`keepass:` secret resolvers
│   ├── integrations/ @mt/integrations — optional metrics exporters (Prometheus, OTel, Sentry, Langfuse; [integrations.md](integrations.md))
│   ├── chrome/                 — MV3 Chrome extension
│   └── vscode/                 — VS Code extension (JSON schema + code lens; hosts the shared components webview, planned)
├── samples/
│   ├── sample1-tutorial/  — ten numbered pipes, simple → complex
│   ├── sample2-practical/ — real book2 EN→RU translation prep
│   └── search-index/      — pipeline-built offline search index (T423)
├── docs/
│   ├── guiding/     — Architecture spec, use cases, samples, vault, onboarding
│   ├── steering/    — Per-package steering docs (incl. canonical tool catalogue)
│   ├── kanban.md    — Implementation roadmap (managed via `at kanban`)
│   └── plans/       — Per-feature implementation plans
├── biome.json
├── turbo.json
├── tsconfig.base.json
└── pnpm-workspace.yaml
```

## @mt/core — Canonical Source Layout

```text
packages/core/src/
├── types/domain.ts   # barrel: active-record entities (Book, Chapter, Chunk, Paragraph, ParagraphLine, LineWord) from ../domain/
├── types.ts          # Source<T>, Tool<I,O>, Target<T>, Exchange<T> (Envelope alias), Lifecycle, RunState
├── contexts.ts       # GlobalContext → RunContext → ToolContext chain (backrefs, no copies)
├── dsl.ts            # barrel over dsl/: definePipeline(), defineTool(), defineSource(), defineTarget(), defineWaypoint(), defineProcess()
├── process.ts        # Process types + isProcess() guard (runnable processes are built by defineProcess([...]))
├── uri.ts            # barrel over uri/: UriRegistry registerSource/Target, resolveSource/Target, parse
├── secrets.ts        # barrel over secrets/: vault-file crypto, keyring, keys, entries, paths
├── text-split.ts     # barrel over text-split/: token/unit/strategy splitting helpers
├── config.ts         # mt.json loader and shape
├── settings.ts       # getSetting() helper
├── store.ts          # Store: atomic file reads/writes under .mt/
├── discovery.ts      # discoverPipelines()
├── module-loader.ts  # importPipelineModule(): the one seam for importing user pipeline modules
├── runnable-loader.ts # loadRunnable()/collectPipelines(): a module's Pipeline or Process
├── pipeline-explanation.ts # barrel over pipeline-explanation/: buildExplanation() model behind `mt explain`
├── pipeline-graph.ts # buildPipelineGraph(): UI node/edge model of one explained pipeline
├── configured-filters.ts # parseFiltersConfig()/loadConfiguredFilters(): project mt.json filters
├── sync/             # manifest, scope, diff, apply (project sync)
├── index.ts          # Public re-exports
└── engine/
    ├── runner.ts         # barrel over runner/: Runner start/pause/resume, state, streams, nested scopes, tools
    ├── state-machine.ts  # RunStateMachine: transition(), canTransition(), isTerminal()
    ├── checkpoint.ts     # createRootCheckpoint(), walkTree(), markDone/Failed/InProgress
    ├── cache.ts          # Cache: content-hash keyed tool output memoisation
    ├── dead-letter.ts    # writeDeadLetter() — failed envelopes
    ├── retry.ts          # withRetry(), getBackoff()
    ├── git.ts            # autoCommit(), execGit()
    └── git-worktree.ts   # createWorktree(), removeWorktree(), mergeWorktreeToMain()
```

## `mt` — Umbrella Package (`packages/mt`)

Leaf package that aggregates the workspace; nothing imports it. Name `mt` is the npm name.

| Entry | Re-exports |
|---|---|
| `mt` | `@mt/core` (DSL, types, Runner) + side-effect registration of `@mt/waypoint` URI schemes, `@mt/filters` builtins and the `@mt/plugins` secret backends |
| `mt/tools` | `@mt/tools` |
| `mt/waypoint` | `@mt/waypoint` |
| `mt/filters` | `@mt/filters` |
| `mt/plugins` | `@mt/plugins` |
| bin `mt` | `@mt/cli` `main()` (`dist/bin.js`) |

Build: `tsc` (src → `dist/*.js`) then `scripts/assemble.mjs` copies built
`@mt/{common,core,tools,waypoint,filters,plugins,webui,router,mcp,cli}`
into `dist/<name>/` and rewrites `@mt/*` specifiers to relative paths, so `npm pack` yields a standalone
tarball (third-party deps listed in `dependencies`; `better-sqlite3` is optional; `mt serve` also uses `h3`; admin UI copied to `dist/ui`).
Binary: `scripts/build-bin.ts` (Bun.build `compile`) → `dist/bin/mt` or `dist/bin/mt-<os>-<arch>` with `--target` (excluded from the tarball). Bundles `dist/ui` (admin UI) and includes `mt serve`.
Details: [plan](../plans/bun-binary-and-mt-package.md).

## @mt/cli — Source Layout

```text
packages/cli/src/
├── index.ts          # main(); arg parsing, command dispatch
├── commands/
│   ├── run.ts        # mt run <pipeline>
│   ├── explain.ts    # mt explain <pipeline> (declaration view, no execution)
│   ├── resume.ts     # mt resume <runId>
│   ├── init.ts       # mt init
│   ├── list.ts       # mt ls runs
│   ├── inspect.ts    # mt inspect <runId>
│   ├── info.ts       # barrel over info/ (args, collect, runs, size, render, util, command) — mt info
│   ├── vault.ts      # barrel over vault/ (args, prompts, entries, secrets, keepass, vlt, command) — mt vault
│   ├── worker.ts     # barrel over worker/ (args, signals, child, run, command) — mt worker
│   ├── tool.ts       # mt tool <name>
│   ├── mcp.ts        # mt mcp (lazy-imports @mt/mcp/server)
│   └── serve.ts      # mt serve [--detach] (lazy-imports @mt/webui/standalone)
└── utils/
    ├── logger.ts     # DuplexLogger (console + file)
    ├── args.ts       # parseInitArgs()
    ├── remote-run.ts     # barrel over remote-run/ (inputs, http, events, artifacts, lifecycle) — remote execution
    └── remote-client.ts  # barrel over remote-client/ (http, sync-protocol, sync-state, config, sync) — remote sync
```

## @mt/waypoint — URI Schemes

Import `'@mt/waypoint'` as a side-effect to register all URI schemes:

| Scheme | File | Description |
|---|---|---|
| `jsonl://` | `jsonl.ts` | JSONL file source/target; supports glob patterns |
| `md://` | `md.ts` | Markdown file source/target |
| `hs://` / `http://` | `http-server.ts` | Long-lived HTTP source (POST endpoint) |
| `http://` / `https://` | `http-target.ts` | Outbound HTTP client target (one request per exchange) |
| `chapter://` | `chapter-output.ts` | Chapter output (language-folder target) |
| `chapter://` | `chapter-input.ts` | Chapter source: `meta.chapterNum` stamped, non-chapter `.md` skipped |
| `schema-doc://` | `schema-doc.ts` | Per-chapter schema-doc output |
| `git://` | `git-worktree.ts` | Git worktree-aware source/target with optional commit |
| `range://` | `range.ts` | Integer range source (`<start>..<end>`, `?step=` magnitude) |
| `void://` | `void.ts` | Discard-everything target sink |
| `console://` | `console.ts` | Terminal target sink (stdout/stderr), per-envelope, target-only |
| `review://` | `review.ts` | Glossary pending-change review-queue target (markdown worksheet) |
| `emit://` | `emit.ts` | Process-wide event-bus publisher target; consumed by an `events://` source |
| (ephemeral) | `ephemeral.ts` | In-memory source/target for tests |

## @mt/tools — Tool Catalogue

All tools live in `packages/tools/src/`, each as a `defineTool()` export. `src/index.ts` is a barrel over
`src/exports/{annotation,core,normalization,modification,verification,quality,stubs}.ts`; files below marked
"barrel" keep their historical path while the implementation lives in the matching directory.

| Barrel | Implementation directory | Purpose |
|---|---|---|
| `core/llm-context.ts` | `core/llm-context/` | Context window fitting (limits, strategies, fitter) |
| `core/llm-gate.ts` | `core/llm-gate/` | Model-gate factories, slots, mocks |
| `normalization/translation-stage.ts` | `normalization/translation-stage/` | Chapter body/title translation stage |
| `normalization/glossary-extractor.ts` | `normalization/glossary-extractor/` | Glossary extraction |
| `modification/browser-translate.ts` | `modification/browser-translate/` | Browser/headless translation engine |
| `modification/browser-translate-server.ts` | `modification/browser-translate-server/` | Translate HTTP server |

| File | Exports | Purpose |
|---|---|---|
| `chapter-validator.ts` | `chapterValidator`, `forbiddenCharDetector`, `typoFinder`, `markdownFormatter` | Structural validation, forbidden chars, broken links, repeated paragraphs |
| `chapter-structure.ts` | `structureStages`, `ChapterReport` | chapter-validator's structural checks, one named stage each |
| `chapter-signals.ts` | `THRESHOLDS`, `analyzeChapter`, `collectProperNouns`, `properNounSourcesOf`, `findTypos`, `isProperNoun` | chapter-quality signals, one named stage each |
| `stage-chain.ts` | `runToolStages` (internal) | Stage chains inside one tool: per-stage metrics + `StageError` attribution |
| `chapter-doc.ts` | (internal helpers) | Chapter YAML-frontmatter doc read/write |
| `schema-doc.ts` | `readDoc`, `writeDoc`, `schemaDocWriter`, `SchemaDocEnvelope` | mdshape schema-doc format + writer (no LLM call) |
| `schema/` | `summaryTool`, `entitiesTool`, `schemaTool`, `metadataTool`, `vocabularyTool` (+ `create*Tool`) | LLM extraction per section via `runPromptWithRetry`, retry loop guard + deterministic fallback |
| `translate-text.ts` | `translateText` | Chapter-level translation via OpenRouter |
| `chapter-translator.ts` | (invokes translateText) | Full chapter translation pipeline |
| `openrouter-tool.ts` | `chatCompletion`, `runPrompt` | Low-level OpenRouter chat completion |
| `md-formatter.ts` | `mdFormatterTool` | Markdown reformatting with configurable width |
| `text-splitter.ts` | `tokenSplitter`, `seriesSplitter` | Split chapters at paragraph boundaries respecting token limits; also hosts the series splitter |
| `token-splitter.ts` | `chunkSplit`, `chunkClean` | Fixate token-bounded chunks with separator lines; tokenize chunks into BPE tokens |
| `word-counter.ts` | `wordCounter` | Word count per envelope |
| `stat-freq.ts` | `statFreq`, `defineStatFreq` | Word / sentence / n-gram frequency report per envelope (offline) |
| `stat-dict.ts` | `statDict`, `defineStatDict` | Ranked translation dictionary from a frequency report, merged into an existing glossary (offline) |
| `chapter-indexer.ts` | (internal) | Chapter indexing/ordering |
| `chapter-stats.ts` | `buildStats`, `collectChapterStats`, `writeStats`, `bodyCharsOf` | Chapter measurement + `schema/stats.json` |
| `chapter-split.ts` | `planSplit`, `createSplitChapterTool`, `writeSplitOutputs`, `readChapterMap`, `splitProduced` | Oversized-chapter split + book-wide renumbering |
| `glossary-index.ts` | `buildGlossaryIndex`, `renderPriorTerms`, `createGlossaryIndexTool` | Per-chapter glossary occurrence index |
| `vocabulary-report.ts` | `buildVocabularyReport`, `writeVocabulary` | Statistical 4/3/2/1-gram vocabulary |
| `entity-projection.ts` | `projectEntities`, `writeEntities` | Glossary-to-chapter NER projection |
| `chapter-quality.ts` | `analyzeChapter` (re-export), `buildQuality`, `createCollectChapterQuality`, `createWriteQualityTool`, `writeQuality` | Offline quality gate + verdict; measurement stages in `chapter-signals.ts` |
| `book-outputs.ts` | `writeSummaries`, `createSummaryWriter`, `summaryWriter`, `writeGlossary`, `writeTitles`, `tagWithGlossary`, `sortChapters` | Deterministic book-stage emitters |
| `preprocess.ts` | `preprocessText`, `createPreprocessChapterTool`, `createWritePreprocessReport`, `applyPreprocessRow` | Gate-aware (`readGatePlan` from core) typo/proofread/gender branch |
| `batch-title-translator.ts` | `createBatchTitleTranslator` | One-request title batches |

## Runtime State Directory (`.mt/`)

Created by `mt init` in consumer projects, not part of this repo.

```text
.mt/
├── runs/<runId>/
│   ├── state.json        # State machine snapshot + checkpoint tree (resume source of truth)
│   ├── context.json      # Frozen run context
│   ├── events.jsonl      # Append-only event log (SSE source)
│   ├── run.log           # CLI lifecycle log
│   ├── logs/<stepId>.log # Per-step engine/tool/source/target logs
│   ├── dead-letter.jsonl # Failed envelopes (when onError: 'dead-letter')
│   └── artifacts/        # Tool/target intermediate outputs
├── cache/                # Tool output memoisation (content-hash keyed)
└── remote/               # Project sync mirrors + last-synced hash map (T203)
```

All file writes use atomic temp-then-rename to prevent corruption on crash.

## Consumer Project Layout

```text
my-book-project/
├── package.json     # devDependency on @mt/core, @mt/cli, @mt/waypoint
├── mt.json          # Project config (book metadata, pipeline paths, secrets, defaults)
├── pipelines/
│   ├── ingest.ts
│   └── translate.ts
└── .mt/             # Runtime state (gitignored)
```

## Per-package `constants.ts`

Each guarded package has exactly one constants module. It is the only home for module-level
**static** values: immutable literals, defaults, regexes and `readonly` arrays/sets that are
shared across modules or encode a default (including env fallbacks).

| Package | Constants file |
|---|---|
| `@mt/core` | `packages/core/src/constants.ts` |
| `@mt/tools` | `packages/tools/src/constants.ts` |
| `@mt/cli` | `packages/cli/src/constants.ts` |
| `@mt/waypoint` | `packages/waypoint/src/constants.ts` |
| `@mt/router` | `packages/router/server/constants.ts` |
| `@mt/webui` | `packages/webui/server/constants.ts` |
| `@mt/mcp` | `packages/mcp/src/constants.ts` |
| `@mt/plugins` | `packages/plugins/src/constants.ts` |
| `@mt/tui` | `packages/tui/src/constants.ts` |

Rules:

- One export = one value. Duplicates across modules collapse to a single export; never keep a
  second copy in another package (import layers forbid cross-package imports anyway).
- Literal tuples use `as const`; arrays and sets use `readonly`/`ReadonlySet`; exported
  declarations are `const` and immutable.
- Section headers group related values (timeouts, limits, regexes, …). Keep the existing
  text/token sections in `@mt/core` intact.
- Public API is unchanged. `@mt/core`'s `index.ts` pins its original constant surface
  explicitly, so new internal constants in `constants.ts` are not re-exported by accident.
  A moved public symbol would need a design + approval first (API-change gate).
- Test fixtures, expected values, function-local values, runtime-derived values, `USAGE` help
  blocks and secret values stay where they are.

Out-of-scope local declarations must carry an escape hatch on the line directly above:

```ts
// constants-allow: single-use at point of use
const FALLBACK_HEADING = 'Chapter'
```

Accepted reasons: single-use at the point of use, value derived from runtime/module state,
typed with a module-local type, structural map (for example `TRANSITIONS`), or a name that
would collide with a different constants export. `scripts/constants-ownership.test.ts` fails
on any module-level `const SCREAMING_CASE` outside `constants.ts` without that comment, and
checks the `LIFECYCLE_TYPES` / `SAFE_PROJECT_ID` dedupes. It runs through
`pnpm lint:ownership`.

## Key Architecture Rules

- `core/` has zero external runtime dependencies beyond TypeScript stdlib (sole exception: `better-sqlite3` for the metrics store — lazily loaded, optional at runtime; see [core.md](steering/core/engine.md#metricsts--metrics-storets--run-metrics-sqlite-wal)). `@mt/integrations` depends on `core/`, never the reverse; it also has zero vendor SDKs (plain `fetch` + Node stdlib). The CLI imports it for its registration side effect only.
- `cli/` imports from `core/`, `waypoint/`, `filters/` and `plugins/` only — never the reverse (sole exceptions: `mt serve` imports `@mt/webui/standalone` and `mt mcp` imports `@mt/mcp/server`, both lazily, so the CLI starts without h3/SQLite)
- `tui/` is HTTP-only — it talks to `mt serve` over `/api/*` and imports no `@mt/*` package (see [tui.md](tui.md) and [layout.md](layout.md))
- `router/` is standalone — zero `@mt/*` imports and zero `@mt/*` deps in its `package.json` (enforced by `packages/router/tests/layers.arch.test.ts`); the OpenRouter key pool is therefore a deliberate copy of `packages/tools/src/core/openrouter-pool.ts`, kept in sync by hand. The one allowed cross-package direction is `webui/ → router/`: `mt serve` mounts the router API on its port via the `@mt/router` mountable builder (T197); the router imports nothing back
- `waypoint/` sources/targets register themselves via URI registry side-effects
- `plugins/` owns the optional vault secret backends (`vlt:`, `keepass:`) and imports `core/` only;
  it registers them through `registerSecretResolver()` as an import side effect, so every process
  that loads a vault (`cli/`, `mcp/`, `webui/`, `mt`) imports `@mt/plugins` at its entry point.
  `core/` keeps the vault file, the `secrets:` backend and the registry and never imports `plugins/`
  (see [plugins.md](plugins.md))
- `tools/` owns every reusable Tool implementation (`defineTool`); `waypoint/` owns every Source/Target/URI
  scheme (`defineSource`/`defineTarget`/`defineWaypoint`/`registerSource`/`registerTarget`); `core/` only defines
  the primitives. No new package for pipeline glue or tool collections. Enforced by `pnpm lint:ownership`
  (`scripts/package-ownership.test.ts`).
- Sources provide stable IDs — engine never mints domain entity IDs
- Pipelines loaded at runtime via `tsx`/`jiti` — no consumer build step
- All file writes are atomic (write temp → rename) — no partial state on crash
- Checkpoint tree is the only resume mechanism — no implicit "last good state"
- Tools always run in-process — the engine calls `tool.invoke()` directly

## Sandbox

`sandbox/` is a top-level playground outside the pnpm workspace globs and the turbo/`pnpm test` gates: a model bench (`sandbox/src/bench.ts`) that runs a built-in EN fixture through the LLM gate tools (`ollama`, `openrouter-free`, `openrouter-pool`, `mock`) and ranks models for EN->RU translation. It imports `packages/tools/src` by relative path and has its own deps (`pnpm --dir sandbox install --ignore-workspace`). See `sandbox/README.md`.
