---
name: mt
description: Use when a project contains mt.json, a .mt/ directory or pipelines/*.ts built with `definePipeline`, or when the user asks to build, run, resume, debug or test a machinum-pipeline (`mt`) ETL pipeline for long-form text (books, chapters, translation), chat with the `mt agent`, manage LLM secrets in the mt vault (secrets/vlt/keepass refs, master key), start `mt serve` / `mt router`, or install this skill with `mt skill`.
---
<!-- skill-version: 1.63.0 | 2026-12-11 -->
<!-- last reviewed against: packages/cli (commands, index.ts), packages/core (annotation, dsl, config, vault, secrets, engine, domain-tree, tool-cli, filters, filter-uri, agent), packages/plugins (vlt/keepass secret backends), packages/integrations (metrics sinks/exporters), packages/waypoint (URI schemes), packages/tools (llm-picker, mock LLM, splitters, translation-reply), packages/filters (builtins), packages/common (shared helpers), packages/mcp (agent tools), docs/guiding/{lifecycle,vault,installation,mock-tools,remote-browser-translate,remote-run}.md, docs/steering/{cli,core,mcp,webui,waypoint,tools,filters,plugins,integrations}.md -->
<!-- last reviewed against: packages/cli (commands, index.ts), packages/core (annotation, dsl, config, vault, secrets, engine, domain-tree, tool-cli, filters, filter-uri, agent), packages/plugins (vlt/keepass secret backends), packages/integrations (metrics sinks/exporters), packages/waypoint (URI schemes), packages/tools (llm-picker, mock LLM, splitters), packages/filters (builtins), packages/common (shared helpers), packages/mcp (agent tools), docs/guiding/{lifecycle,vault,installation,mock-tools,remote-browser-translate,remote-run}.md, docs/steering/{cli,core,mcp,webui,waypoint,tools,filters,plugins,integrations}.md -->

# mt (machinum-pipeline) for coding agents

`mt` is a TypeScript ETL engine for long-form text. Data flows
`Source (URI) -> [Tool -> Tool -> ...] -> Target (URI)`, every step is checkpointed, and a failed or
paused run resumes where it stopped. Pipelines are ordinary TS modules.

Check the binary first: `mt --version`. On Linux `/usr/bin/mt` is the tape tool, not this one. If
`mt --help` prints tape usage, use the wrapper name (`mt-cli`) or the full path to the binary.

## Project layout

```text
mt.json              project config (committed)
mt.local.json        optional, gitignored; pulled in via "imports": ["./mt.local.json"]
.env                 secrets.envFile (gitignored); process.env always wins over it
pipelines/*.ts       pipeline modules (default export = the pipeline)
.mt/                 state dir (gitignored)
  run.lock           one live writer per project; a second run is refused (`MT_LOCK_IGNORE=1` off)
  runs/<runId>/      state.json, context.json, events.jsonl, run.log, logs/, dead-letter.jsonl, artifacts/
  cache/             content-hash memo for cacheable tools
  vault.json         vault entries (refs only, never plaintext keys)
  master.key         master key for the secrets store (0600, gitignored, back it up)
  remote/<projectId>.sync.json  last-synced SHA-256 map for `mt remote sync`
  remote/<projectId>/           server-side project mirror (source + .mt/runs/<id>/)
                                (remote run starts here; projectId is mandatory)
  workers/<workerId>.json       main-side mt worker registration (T205)
  worker/<mainId>/              worker-side project mirror (T205)
```text

Run ids are `<crc32>-<YYYYMMDD>-<color>-<4alnum>` (e.g. `dac5ffcf-20261127-blue-khec`). The first
segment is the *family*: CRC-32 of the pipeline source text, shared by every rerun/replay of an
unchanged file (persisted as `family` in `state.json`, kept by `mt resume`); editing the file starts a
new family. `GET /api/runs` exposes it, and `runIds` from a `defineProcess` start share one family.

`mt init` scaffolds `mt.json`, `.mt/`, `.gitignore` entries, `.mt/master.key` and the
`slots/{metrics,git}.ts` template files (written once, never overwritten).

`mt.json` keys you will touch: `project.name`, `pipelines[]`, `uris{}` (named aliases),
`filters{}` (project `filter://` names, see Pipeline DSL),
`metrics.sinks[]` (metrics exporters: `prometheus`, `otel`, `sentry`, `langfuse`; env `MT_METRICS_SINKS`),
`settings.llm.{tool,model,use}`, `settings.constants.<NAME>` (tunable overrides, below),
`settings.translate.body.{blockLines,concurrency,maxTokens,terms}` (chapter body translation; env
`MT_TRANSLATE_BLOCK_LINES` / `_CONCURRENCY` / `_MAX_TOKENS` / `_TERMS` overrides),
`settings.translate.budget.{maxChars,thinkReserve,slotsReserve,outputReserve}` (per-model chunk
budget in RU chars for the chunks:// body flow and the context slots; env
`MT_TRANSLATE_BUDGET_{MAX_CHARS,THINK_RESERVE,SLOTS_RESERVE,OUTPUT_RESERVE}` overrides; defaults
12000 / model-derived / 25% of maxChars / maxChars/2 — `chunkChars = maxChars − reserves` sizes the
chapter parts, `min(slotsReserve, chunkChars/4)` caps the context-slot blocks), `secrets.envFile`,
`imports[]`, `defaults.{retry,onError,concurrency}`,
`meta.slot` (default slot name) and `slots{}` (slot-template bindings: `from`, `pipelines[]`,
`exclude[]`, `enabled`; declaration order outermost first),
`scripts.{install,start,end,stop,exit,resume,error}` (paths to hook pipelines), `router.port`,
`serve.tokenRef` (secret ref for the admin-API bearer token; never plaintext),
`remote.{url,tokenRef,projectId,sync.{include,exclude,maxFileBytes,mode}}` (project sync peer;
tokenRef is a ref, mode `git` is reserved/deferred).

## Pipeline DSL

```ts
import { definePipeline } from 'mt'          // legacy: '@mt/core'
import { chapterDoc } from 'mt/tools'        // legacy: '@mt/tools'
import 'mt/waypoint'                         // REQUIRED side effect: registers URI schemes

export default definePipeline({ id: 'translate', retry: { max: 3, backoffMs: 1000, strategy: 'exp' }, onError: 'fail-run' })
  .from('jsonl://./input/*.jsonl')           // Source: URI string (preferred) or instance
  .flatMap((item) => [item])                // 1 -> N; sync or async producer
  .subflow('#paragraphs', paragraphPipe)     // 1 -> N split; child runs synchronously as a side branch
  .subflow('#chunks', chunkPipe)             // chunkPipe writes each child with .to('chunks://ladder')
  .tap((ex) => log.info('msg', { id: ex.id })) // observe full Exchange, stream unchanged
  .log('debug')                              // sugar over .tap(): '<ISO-ms> [INFO] [debug] <id> <item>'
  .before((ex, ctx) => ex)                   // wrap every tool invoke; may swap the exchange, throw = error policy
  .after((ex, ctx) => ex)                    // after successful tool invoke only; may swap the output
  .around(async (ex, ctx, next) => next(ex)) // middleware: before/after the rest of the chain + tool (onion-nested)
  .use(chapterDoc, { onError: 'skip-item' }) // Tool step; per-step retry/onError override
  .use(tool, (env) => withMeta(env, { k: 'v' })) // Tool step; params fn transforms the incoming exchange pre-invoke
  .subflow('batch://?size=5', batchPipe)     // fan-in: packages of 5 run through batchPipe
  .subflow('batch://slide?size=3', slidePipe) // sliding windows (overlapping)
  .subflow('batch://', bareBatchPipe)        // bare form: size from MT_BATCH_SIZE (default 5)
  .subflow('batch://members', memberPipe)    // per-member child: source + return injected
  .subflow(otherPipeline)                    // inline nested pipeline, same Runner
  .subflow('filter://no-repetition?min=8')   // named filter: keep/drop pass, no child pipeline
  .filter((ex) => typeof itemOf(ex) === 'string') // inline predicate filter step (same engine node)
  .fork(branchA, branchB, branchC)           // parallel: branches per envelope, deterministic merge
  .forkSync(childPipeline)                   // sequential: child Runner per envelope
  .to('md://./out')                          // Target
```text

- `log` (import from `'mt'` / `'@mt/core'`) — process-level console logger emitting the standard
  line (`<ISO-ms> [LEVEL] msg[ {meta}]`). `log(message, meta?)` is INFO; `log.info/warn/error/debug`
  mirror it (debug gated on `MT_DEBUG`). Prefer it over `console.log` in pipeline code, e.g.
  `.tap((ex) => log.info('msg', { key: value }))`.
- `.use(tool, paramsFn?)` — optional per-step params fn `(env, ctx) => Exchange | void | Promise<…>`
  transforms the incoming exchange (e.g. `withMeta`) just before the tool's `invoke` — applied
  first, then the pipeline's interceptors. It runs inside the step's retry/error policy with the
  same `ToolContext` the tool gets; returning void keeps the incoming exchange. The second
  argument may instead be the `{ retry?, onError? }` overrides object (a function = params, an
  object = overrides).
- `.before()`/`.after()`/`.around()` — user-facing interceptors wrapping every `.use()` tool
  invocation (same `ToolContext` the tool gets; registrations stack in registration order).
  `before` runs pre-invoke, may swap the exchange, a throw skips the tool and follows the
  step's retry/error policy. `after` runs post-success only (never on error), may swap the
  output. `around(ex, ctx, next)` is onion-style middleware — `next` invokes the remaining
  arounds + the tool; first registered is outermost. Fork/subflow/batch children without
  their own interceptors inherit the parent's chain.
- `gitStage` / `createGitStage({ pathspecs?, repoRoot? })`, `gitReset` / `createGitReset({ mode?, ref?, pathspecs?, repoRoot? })`, `gitCommit` / `createGitCommit({ message?, stage?, pathspecs?, repoRoot? })` (`mt/tools`) — git tools. Stage pathspecs come from options / `meta.gitPaths` / `git add -A`; commit message: option → `meta.commitMessage` → generated `mt(<pipelineId>): <n> envelopes`; sets `meta.commit` (short hash). Category `git`.
- `gitMessageCreator` (TL282) sets a deterministic one-line `meta.commitMessage` (`mt(<pipelineId>): <summary>`, ≤100 chars); `commitTiming` is an `around` interceptor writing `meta.commitTimingMs`; `metricsAround` publishes one `metrics` bus event per tool invocation (`outcome`, `durationMs`, running `count`/`totalDurationMs`) — the `slots/*.ts` templates use all three. Read metrics with `.from('events://metrics')`.
- `waitForFile` / `createWaitForFile({ path, pollMs?, timeoutMs?, consume? })` (`mt/tools`) — latch
  step: polls for a file (default `./latch/{item}.latch`; `{item}`/`{id}` interpolated), optionally
  deletes it, and passes the item through with `latchFile` set. Handy for deterministic stop/resume
  demos.
- Data carrier is the Exchange `{ id, item, items?, meta, variables }`. Cardinality changes ONLY via
  `.flatMap`, the fan-in batch subflow `.subflow('batch://?size=N', pipe)`, or the split form
  `.subflow('<source>', pipeline)`
  (`'paragraphs://'`, `'#paragraphs'`, or a buffer URI like `'paragraphs://ladder'`; the same
  spellings work for `chunks`, `paragraphs`, `lines`, `words`, `tokens` and `series`) which
  resolves a registered splitter and fans out 1 -> N; the child pipeline runs synchronously as a
  side branch and the PARENT stream passes through unchanged. Publishing into an entity buffer is
  an explicit target: the child writes with `.to('<scheme>://<namespace>')` (reset at stage
  start, append per envelope) and the next stage reads `.from('<scheme>://<namespace>')`
  (`chunks://` == `chunks://default`); a child without a target gets `void://` injected. The
  child must not declare its own `.from()` (TypeError). `series` needs no buffer. Import
  `mt/tools` (or any `@mt/tools` symbol) to register the splitters, and `mt/waypoint` to register
  the buffer schemes. Bare `'paragraphs'` is rejected.
  The `series` splitter parses chapter markdown, emits numbered `ChapterDoc` parts with `series`
  frontmatter only when the chapter is large enough, and otherwise returns the original markdown
  as one unchanged item. Its size threshold is the tunable `SERIES_SPLIT_TARGET_CHARS` (see
  below). The `chunks` splitter parses chapter markdown into core `Chunk` entities using the
  chunk-size chain (`MT_CHUNK_SIZE`). Source ids are stable; the engine never mints them.
- `Chapter` is an active-record entity: `{ id, meta: { bookId, url?, index? }, text, terms? }`; `text` is
  full markdown (`# title` + content), `chapter.body()` returns the `ChapterBody` view (`value()` /
  `title()` / `content()` / `terms()`), `chapter.terms` are the `ReportedTerm[]` the translation model
  reported (`{ term, ru: string | null, type }`, `[]` when there is no report; the translator writes
  them into the chapter doc's `terms:` frontmatter and `readChapterDoc` reads them back), and
  `chapter.chunks()[0].paragraphs()[0].lines[0].text = '…'` writes back through `chapter.text` /
  `toMarkdown()`. `Chunk.text`, `Paragraph.text`, `ParagraphLine.text` and `LineWord.text` are the
  text payloads; `Chunk.paragraphs()`, `Paragraph.lines`, `ParagraphLine.words()` descend.
  `chapterTree(chapter)` / `parseChapterTree(markdown, { id, meta })` (`mt` / `@mt/core`) return
  the same view under its historical node names. `opts.splitChunks` / `opts.splitParagraphs` /
  `opts.splitLines` / `opts.splitWords` / `opts.tokenize` plug in tool splitters;
  `chunk.tokens()` needs `tokenize`.
- Use `.fork(...pipelines)` for per-envelope branch nesting, **not** for splitting: a split is an
  inline 1 -> N transformation of the current stream (`.subflow('<source>', pipe)`). `.fork()`
  runs every branch concurrently per envelope via real `Promise.allSettled`, each on an isolated
  deep-cloned envelope, with one checkpoint node per parent/branch and a deterministic
  declaration-order merge; a branch failure fails the run after all branches settle.
  `.forkSync(...pipelines)` runs the branches sequentially (one fork step per branch, chained),
  each merging back in arrival order. Both forms validate at definition time: every branch must
  be a pipeline without its own `.from()`; a branch without a target merges back into the parent
  stream, an explicit `.to()` redirects it.
- **Filters** drop items instead of transforming them. `.subflow('filter://<name>[/<pos>…][?<key>=<value>…]')`
  pushes one engine-internal `filter` step (a real, checkpointed step: no child pipeline, no nested
  run); `.filter(predicate)` is the same step with an inline predicate — `.filter('filter://odd')` and
  `.filter('odd')` are TypeErrors, named filters go through `.subflow()`, and a child pipeline passed to
  the filter form is rejected too. `true` (or `{ keep, reason? }`) keeps the envelope, `false` drops it;
  a throw is an item error under `onError`, never a drop. A batch package is judged per member and a
  package that keeps nothing is dropped whole; survivor ids/meta/variables stay. The pass is sequential
  and order-preserving. Drops log at DEBUG (`MT_LOG_LEVEL=debug`); every step ends with INFO
  `filter '<uri>' kept N dropped M` and `step-done` stats `{ filter, kept, dropped }` in `events.jsonl`.
- Named filters resolve through `GlobalContext.filters` (project `mt.json` declarations) and then the
  process-wide code registry in `@mt/core`:
  `defineFilter(name).params([{ name, in: 'path'|'query', type: 'string'|'number'|'boolean'|'range' }])`
  `.describe('…').appliesTo('number'|'string'|'exchange')` then exactly one of
  `.when((ex, params, ctx) => …)` (stateless) or `.prepare(async (input, params, ctx) => predicate)`
  (a pre-pass over a replayable tee of the input — derived state is **never** persisted, a resumed run
  re-derives it), finished with `.register()`. `defineFilterAlias(name).to('filter://…').describe('…')
  .register()` is a transparent second name (no engine node). Filters and aliases share one namespace;
  a duplicate name is a definition-time error, re-registering the same definition is a no-op.
- Builtins: the `@mt/filters` package registers them as a side effect of being imported (like
  `mt/waypoint` for URI schemes): `odd`, `even`,
  `gt/<n>`, `lt/<n>`, `between/<a>..<b>`, `non-empty`, `matches/<pattern>`, `id-starts/<prefix>`,
  `non-blank`, `no-url`, `no-ads`, `no-boilerplate`, `no-repetition?min=8`, `no-typo-symbols`,
  `min-length/<n>`, `max-length/<n>`, `chapter-min-length` (stateful: resolves the threshold before
  the first decision), `chapter-longer-than-avg?factor=1.5` (stateful: keeps chapters over
  `factor`× the stream mean, for a following split), `preprocess-needed?plan=<path>[&force=true]` (stateful:
  keeps the whole stream only when the quality artifact verdict is `preprocess`) and the `series-filter` alias. Catalogue:
  `pnpm filters` (Markdown/`--json`), annotations: `pnpm annotations --kind filter` (`FT###`). The `mt`
  runtime registers them for you (`mt run`/`resume`/`explain`/`install`, `import … from 'mt'`); a bare
  `@mt/core` library process imports `@mt/filters` (or `mt/filters` from the umbrella) itself.
- `pipe()` is `definePipeline()` under a child-oriented name (same builder; the idiomatic argument to a
  real `.subflow('<source>', pipe)` child).
- `definePipeline(config, ...templates)` — **slot templates** (`docs/steering/core/slots.md`). A template
  pipe marks endpoints as holes with `?slot=<name>` (`git://?slot=main`) or a bare `slot://?slot=<name>`
  pass-through; `applyTemplate` fills each hole with the host's real endpoint via the reserved `inner=`
  param at definition time and returns an ordinary pipeline. `mt.json` `slots{}` binds templates to pipes
  without a source change (`loadRunnable`), applied outermost-first; `enabled: false` opts out. `mt init`
  writes `slots/git.ts` (in-place `git://`, scoped commit) and `slots/metrics.ts` (`metrics` bus event).
  Distinct from `defineComposableTool` `slots` (those compose tools, not pipelines). A host with a root
  `.to()` wraps that target; a host with no root target whose last root step is a subflow/batch step
  binds the child's target instead (the host source and root steps stay).
- mt.json `filters` declares project-scoped names, resolved into `GlobalContext.filters` (never the
  process-wide code registry), so two projects served by one process cannot collide:
  `{ "short": { "kind": "builtin", "use": "min-length", "n": 200 } }` (binds an already-registered
  filter; every extra key is one of its params) or `{ "title-only": { "kind": "module",
  "from": "filters/title-only.ts" } }` (default export = predicate function or
  `{ when | predicate | prepare, params?, appliesTo?, description? }`; `from` must stay inside the
  project tree). `describe` is optional catalogue text. A colliding name fails at load.
  `.subflow('filter://<name>')` is a pending ref at definition time and resolves at step
  initialization (and in `mt explain`) against the project scope, then the code registry. A
  `builtin` binding resolves against the builtin set the entry point imports (`mt` CLI, including
  its lazily loaded `serve`/`mcp` servers, and the umbrella do), so no pipeline-side import is
  needed.
- `onError`: `fail-run` (default) | `skip-item` | `dead-letter` (-> `.mt/runs/<id>/dead-letter.jsonl`).
- A **root** pipeline with a source and no target is valid: the Runner appends a `void://` target
  that discards the envelopes (and counts them for the checkpoint). Nested children keep their own
  contract — a `.fork()` branch without a target merges back into the parent stream.
- Pipelines are real modules: plain `import`, `console.log`, conditionals work. No build step.
- `id` defaults to the file name. `mt resume` refuses with `pipelineId mismatch` if it changed.

### URI schemes (from `mt/waypoint`)

| URI | Use |
|---|---|
| `jsonl://./f.jsonl` | JSON lines; source accepts globs; each line `{ "item": ... }` |
| `md://./dir` or `md://./f.md` | Markdown files / single file; source `?split=chunks\|paragraphs\|lines` fans each file out with that registered splitter; target `?series=true` runs the registered `series` splitter before writing (the split a `.subflow('series://', pipe)` side branch performs). Dir mode writes `chapter<num>.md` from `meta.chapterNum` (must be a non-negative integer — negative/fractional/string values and duplicate numbers throw instead of being rewritten or overwriting, `0` is honoured); the legacy `meta.chapter` routing key may also be one safe path segment (`chapter1-counts.md`) |
| `chapter://./en/` | chapter target: writes `<dir>/[<lang>/]chapter<num>.md` from `meta.lang` + `meta.chapterNum`. `chapter://<dir>` or `chapter://<file.md>` source: one envelope per chapter with `meta.chapterNum` already stamped — file **names** decide the corpus (normalized `chapter7.md`, or authored `chapter-1.en.md` with the inline lang beating the folder), and the `# Chapter N` / `# Глава N` heading fallback runs only when no name in the corpus carries a number, so derived artefacts that repeat a chapter heading (`schema/chapter1.summary.md`) stay out; a single `.md` file root yields one envelope; `?only=1,3` or `?only=1-3` narrows (else `MT_ONLY_CHAPTERS`), order is lang → number — not `md://`'s path order, so replacing a `md://` entry point reorders the stream and invalidates existing run cursors |
| `book://./out/book` | book target — writes `book.md` (the book) + `book.json` (TOC + warnings); feed it the output of the `bookCompiler` tool (`mt/tools`) |
| `hs://http://...` | HTTP source (`POST <path>` ingest). Shares the `mt serve` listener when run in the same process/port; `/health` and `/events` move under the ingest path when shared; `/api/*` ingest paths are rejected |
| `http://host/path` / `https://host/path` | HTTP target — one request per exchange; `?method=POST\|PUT\|PATCH\|DELETE`, `?bearer=ENV_NAME` (env/vault ref, never inline), `?timeoutMs=`, `?retries=`, `?batch=true` (body carries `items[]`), `?contentType=json\|item\|text`, `?header.X-Foo=bar`; `hs://` is source-only |
| `mem://<name>` (alias `ephemeral://<name>`) | process-local in-memory buffer, source + target; both schemes share one key space |
| `git://./out?via=jsonl&branch=<b>&commit=on-close` | git worktree wrapper — wraps any inner scheme (`via` names it, required); `branch` names the worktree branch, `commit=on-close` auto-commits + merges on close |
| `git://?inner=<endpoint>&commit=on-close` | in-place git wrapper (slot templates) — runs the inner endpoint in the **working tree**, no branch switch; on close commits only its resolved output root as a pathspec. Message: last `meta.commitMessage` > `?message=` > generated. `?onNoGit=journal\|fail` (default journal appends `.mt/history.jsonl`). `git://?slot=<name>` alone is a definition-time hole |
| `schema-doc://./dir` / `schema-doc://./f.schema.md` | schema-doc target writes one `<dir>/chapter<num>.schema.md` per envelope; source reads a directory of `chapter<num>.schema.md` files (one envelope per file, sorted by chapter) or a single `.schema.md` file (one envelope). `range://`, `void://` = range source, discard target |
| `console://?format=auto&prefix=…&envelope=true&stream=stderr` | terminal target sink; `format` = `auto`/`json`/`pretty`, optional prefix/envelope/stream; target-only |
| `events://<channel>` | source: live subscription to the process-wide event bus — a custom channel (published with `emitEvent()`) or a lifecycle type (`events://started`); `?only=a,b` filters lifecycle types, `?limit=N` / `?timeout=<ms>` end the stream. target: run-scoped lifecycle log |
| `emit://<channel>` | target: publishes one custom event per envelope on the process-wide bus (`?payload=item\|items\|envelope\|meta`, default `item`); an `events://<channel>` source in the same process receives it. Target-only |
| `chunks://<ns>` … `words://<ns>` | typed ladder buffers, source + target; fill with a split-form subflow child writing `.to('chunks://ladder')` and read with `.from('chunks://ladder')` (omitted ns = `default`) |
| `@name` | alias from `mt.json` `"uris": { "en": "md://./chapters/en" }` or code (`defineWaypointAlias`) -> `.to('@en')` |

Custom steps: a Tool is `{ name, version, invoke(exchange, ctx), cacheable? }`; set `cacheable: true`
for content-hash memoization in `.mt/cache/`. Use `defineWaypoint` for custom Sources/Targets.
Publish a tool as a standalone CLI with `runToolCli(tool)` from `mt`: the bin script is
`#!/usr/bin/env node` + `process.exitCode = await runToolCli(tool)`; it reads one JSON exchange on
stdin and writes the persisted envelope as one stdout JSON line (errors on stderr, exit 1).

### Programmatic aliases

Tools, waypoints, schemes and filters share the `define*Alias(name).to(target).register()` builder shape:

```ts
import { defineFilterAlias, defineSchemeAlias, defineToolAlias, defineWaypointAlias } from 'mt'

const short = defineToolAlias('short-name').to(someTool).describe('…').register()
// returns a Tool facade: same invoke/cacheable/idempotent/args, name = alias

defineWaypointAlias('@en').to('md://./chapters/en').register()   // code-level @name
defineSchemeAlias('mem').to('ephemeral').register()             // scheme shorthand
defineFilterAlias('cheap').to('filter://lt/10').register()      // filter:// namespace
```

- Tool aliases accept a `Tool` or another alias name; inspect with `resolveToolAlias(name)` /
  `listToolAliases()`.
- Filter aliases accept any `filter://` URI and are transparent (no engine node, no runtime cost): they
  expand inside `resolveFilter()`, share one namespace with filters, cap chains at 10 hops and reject
  cycles. Inspect with `listFilterAliases()` / `resolveFilter('filter://cheap')`.
- `@name` resolution order: `mt.json` `uris` first, then code aliases; chains cap at 10 hops with
  cycle detection.
- Scheme aliases share the canonical scheme's Source/Target/splitter/buffer factories and key
  space; cycles are rejected at registration. `mem://` is registered this way.
- Duplicate alias with the same target is a no-op; a different target is a hard definition-time
  error.

### Runtime annotations

One mechanism, five sealed kinds: `tool` (`TL###`), `waypoint` (`WT###`), `useCase` (`UC###`),
`filter` (`FT###`) carry an ID; `category([...])` carries a non-empty list of lowercase kebab-case names
(e.g. `category(['validator', 'markdown'])`). Annotations are frozen records attached to runtime
values; the annotated value's shape does not change. `annotations` is **optional** on `defineTool` —
user-defined tools may omit it entirely.

```ts
import {
  annotate,
  annotationsOf,
  category,
  defineTool,
  filter,
  listAnnotations,
  tool,
  useCase,
  waypoint,
} from 'mt'

const myTool = defineTool({
  name: 'chapter-validator',
  version: '1.0.0',
  description: '…',
  invoke: async (ex) => ex,
  // optional: user tools may omit `annotations` entirely
  annotations: [
    tool('TL200', { refs: ['UC055'] }),
    useCase('UC055'),
    category(['validator', 'markdown']),
  ],
})

annotate(myWaypointFactory, waypoint('WT900', { meta: { schemes: ['mine'], direction: 'source' } }))

annotationsOf(myTool)            // annotations on one value
listAnnotations('useCase')       // process-wide registry, optionally filtered by kind
```text

- `annotate(target, ...annotations)` returns the same value; at most one annotation per kind.
- `tool(id, spec?)`, `waypoint(id, spec?)`, `useCase(id, spec?)`, `filter(id, spec?)` validate the ID
  (`^PREFIX\d{3,}$`) and freeze the record. `category([...], spec?)` takes a non-empty list of lowercase
  kebab-case names (deduped, frozen) and has no `id`. `spec` accepts `name`, `description`, `refs` and
  `meta`.
- `annotationsOf(target)` reads the annotations on one value; `listAnnotations(kind?)` reads the
  process-wide registry. Use-case IDs may repeat across implementations; tool/waypoint/filter IDs should
  be unique. `annotationOf(target, 'category')` narrows to the category record.
- `FT###` IDs are allocated by `@mt/filters` (`defineBuiltinFilter()` seals the annotation on the
  definition record, because registry entries are frozen); index and next free number:
  `docs/steering/filters.md`, or `pnpm annotations --kind filter`.

### Tool argument declarations

`defineTool({ args })` accepts raw `ToolArg` objects, but author them with the wrappers from `mt`:
`itemArg({ type?, required?, description })` (name defaults to `item`, `required: true`),
`metaArg({ name, ... })` (`required: false`, rejects a `meta.` name prefix), and
`variableArg({ name, direction?, ... })` (`required: false`, `direction: 'in'` by default; use
`'out'` for values the tool produces). `mt tools call <name> --info` shows a DIRECTION column.

## CLI

All commands run from the project root. Exit code 0 ok, 1 error/usage (messages on stderr).

| Command | What it does |
|---|---|
| `mt init [--settings <json>\|-s] [--force] [--no-master-key]` | scaffold project; `--settings` also writes `pipelines/example.ts`; writes `slots/*.ts` once and the `mt.json` `meta.slot`/`slots` block; `--force` overwrites `mt.json`/sample but never slot files or an existing `slots` block |
| `mt run <pipeline.ts>` | run in foreground; runs `scripts.start/end/error/stop/exit` hooks; Ctrl-C pauses. `--remote [url]` pushes, starts, streams, and pulls on a remote `mt serve`; `--json`/`--jsonl` = JSONL on console, `run.log` and step logs; `--only 1,2,3` or `--only 1-3` narrows every `chapter://` source in this run (local only; rejected with `--remote`/`--on`) |
| `mt explain <pipeline.ts> [--pipeline <name>] [--json]` | import the module but describe the declared dataflow without running it; no `GlobalContext`/`.env`/vault, no run id or `.mt` writes |
| `mt install` | add any missing `slots/*.ts` + `mt.json` `slots` block, then run the `scripts.install` hook pipeline |
| `mt resume <runId> [pipeline.ts]` | resume from the first non-done node; file comes from `state.json` unless given. Reuses the run's recorded `MT_ONLY_CHAPTERS` selection. `--remote [url]` re-attaches to a live remote run (unpauses when paused); `--json`/`--jsonl` = JSONL on console, `run.log` and step logs |
| `mt ls runs` | table of runs (id, pipeline, state, start) |
| `mt inspect <runId> [--events <n>] [--steps <n>]` | checkpoint tree, run metadata, per filter step the `kept`/`dropped` counters (from `events.jsonl`), the last events (`events.jsonl`, default 20), and the tail of every `logs/<stepId>.log` (default 5 lines each); failed steps print first with their last error line. A legacy run with only `run.log` still shows its last five lines |
| `mt info [--json] [--runs <n>]` | read-only project/state report: effective `mt.json` (imports + defaults, credential-looking values masked), `.mt` sizes/run health/slow steps, runtime + secrets-presence booleans; no pipeline import or writes |
| `mt doctor [--json] [--probe]` | preflight before a run: parses `mt.json` + imports, resolves the backend, lists every stage (named exports of the `mt.json` pipelines, deduped by name) with its model and scored candidates, and flags unresolved vault/`secrets:` refs without printing values; `--probe` sends one short completion per distinct backend/model (10 s timeout); exit 1 on any fail, `{ schemaVersion: 1 }` with `--json` |
| `mt tool <name> [--pipeline <file>]` | run one tool standalone: JSON Exchange on stdin, JSON on stdout |
| `mt tools list [--json] [--pipeline <file>]` | catalogue of the callable tools: `@mt/tools` built-ins plus every tool used by the pipelines in `mt.json`; Markdown table by default, `{ schemaVersion: 1, tools }` JSON with `--json` (includes `args` per tool) |
| `mt tools call <name> [--info] [--pipeline <file>] [--item <string\|json>] [--meta <json>] [--var k=v]... [--json]` | run one tool standalone or inspect its arguments: `--info` prints metadata, cacheable/idempotent and declared args table without invoking; otherwise piped stdin is the JSON Exchange or flags build it; prints `item` by default, the whole Exchange with `--json`; logs on stderr |
| `mt worker --main <url> [--token-ref <ENV_OR_REF>] [--name N] [--tag a,b] [--max-runs N] [--allow-pipeline GLOB]` | dial out to a main `mt serve`: register, mirror the project into `.mt/worker/<mainId>/`, hold the signal stream, spawn child `mt run` per `run`; drain then exit 0 (T205) |
| `mt serve [--port N\|0] [--host H] [--no-router] [--token-ref <ENV_OR_REF>] [-d\|--detach]` | admin API + UI + SSE, with the router LLM gateway built in on the same port (`--no-router` disables); `hs://` sources on that `host:port` reuse the same listener; `--token-ref` takes an env var name, `env:NAME`, or `vlt:`/`keepass:`/`secrets:` ref (no plaintext `--token`); detached state in `.mt/backend/{pid,server.log}`; `--detach` prints the PID only after `/api/health` answers, otherwise prints the log tail and exits 1 |
| `mt remote sync [--push\|--pull] [--dry-run] [--prune] [--force] [--watch] [--url <url>] [--token-ref <ENV_OR_REF>] [--run <runId>] [--allow-version-mismatch]` | sync project sources to a remote `mt serve` mirror, or pull a run's outputs + `.mt/runs/<id>/`; `--watch` = push dev loop (300 ms debounce); conflict refuses unless `--force` |
| `mt router [--port N] [--host H] [--mock] [--log-dir D] [-d]` | standalone keyless LLM gateway, API-only (also built into `mt serve`); token only via `MT_ROUTER_TOKEN` |
| `mt agent [-p <text>] [--mode assist\|book] [--model <id>] [--cwd <dir>] [--json]` | chat with the mt agent over this project (Pi session + mt tools, below); no `-p` = REPL |
| `mt mcp` | start the MCP server over stdio (JSON-RPC 2.0 on stdin/stdout): `initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`; the project root is `MT_PROJECT_ROOT` or the cwd; `agent_init`/`agent_prompt` expose the mt agent to the client |
| `mt vault <sub>` | secrets, see below |
| `mt skill [...]` | print/install this file, see below |
| `mt --help`, `mt --version` | |

Examples:

```bash
mt init && mt run ./pipelines/example.ts
mt run ./pipelines/example.ts --on gpu-box --remote http://main:7777   # worker routing
mt worker --main http://main:7777 --token-ref env:MT_MAIN_TOKEN --tag gpu,docker
mt explain ./pipelines/example.ts             # flow, events and log paths; no execution
mt explain ./pipelines/example.ts --json      # same, machine-readable
mt info                                       # effective config (secrets masked) + .mt state
mt info --json                                # stable schemaVersion: 1 document
mt info --runs 0                              # every run in the report
mt doctor                                     # preflight config, vault refs and stage models
mt doctor --probe                             # + one short completion per backend/model
mt doctor --json                              # stable schemaVersion: 1 document
mt ls runs
mt resume 8f3a1c2e                      # after a crash or Ctrl-C
echo '{"item":"hello"}' | mt tool <name>      # name from a tool step of a pipeline in mt.json
mt tools list                                 # every callable tool: built-ins + pipeline tools
mt tools call <name> --info                   # print declared args and metadata without invoking
mt tools call <name> --item 'hello'           # flags instead of stdin
mt tools call <name> --item 'hello' --var lang=de --json
mt remote sync --push --dry-run               # sync plan against remote.url from mt.json
mt remote sync --push --watch                 # mirror local edits to the remote
mt remote sync --pull --run <runId>           # pull target outputs + run state locally
mt agent -p "which pipelines are declared?"   # one agent turn over this project
```text

### Agent (`mt agent`, T391–T393)

`mt agent` runs a headless Pi session over the project with the `mt_*` tools. It is a *consumer*
of pipelines, not a tool step: it talks to the vault entry `agent` and never becomes part of a run.

```bash
mt agent                                       # REPL on the current project
mt agent --mode book                           # book operator: mt tools only, no file/shell tools
mt agent -p "run pipelines/books.ts and report the state"
mt agent -p "list runs" --json                 # every AgentEvent as one JSON line on stdout
```

- Modes: `assist` (default, Pi's built-in read/edit/bash/write tools stay active) and `book`
  (`noTools: 'builtin'`; only the `mt_*` tools below, so a book run cannot touch the filesystem).
- `mt_*` tools: `mt_init`, `mt_run`, `mt_explain`, `mt_info`, `mt_list` — the same operations as the CLI
  (`mt_run` = one pipeline file → `{ runId, state }`). Read `mt.json`/pipelines through them; do not invent ids.
- Endpoint: vault entry `agent` (override with `MT_AGENT_VAULT`), model from `--model` >
  `MT_AGENT_MODEL`/`MT_LLM_MODEL` > the entry's `defaultModel`/`models[0]`. A missing entry fails with
  the entry name and how to create it; secrets never appear in errors.
- Output: assistant text on stdout (`--json` = JSONL events); tool trace, notices and errors are
  single `formatLogLine` lines on stderr. A failed or aborted turn exits 1. Ctrl-C aborts the turn (REPL
  continues). `--cwd` selects the project root.
- Pi is an **optional** dependency: without `@mariozechner/pi-coding-agent`/`pi-ai`, `mt agent` fails with
  `The mt agent needs the optional dependencies …` — everything else (`mt run`, `mt serve`, …) still works.
- The single-file binary does **not** bundle Pi and cannot load it at runtime (Bun's compiled-binary
  resolver ignores package.json `exports`); `mt agent` there reports the optional-dependency error.
  Use the npm install of `mt` (Node) or the dev docker container for the agent.
- The webui agent API is **on by default**; `MT_AGENT_WEB=0` (or `false`) is the only opt-out and makes
  every `/api/agent/*` route a 403. The docker compose **dev** stack (`mt-web`) passes `${MT_AGENT_WEB:-1}`
  and seeds the `agent` vault entry once — provider `ollama`, default model `deepseek-v4.1-flash:cloud`,
  no key. The endpoint comes from `MT_OLLAMA_URL`. The prod binary service does not run the agent.
- The same agent is reachable over MCP: `mt mcp` serves `agent_init` (create the session, `mode`
  `book` by default) and `agent_prompt` (one turn → `{ text, tools }`).

### Project sync with a remote `mt serve` (T203)

`GET /api/sync/manifest` and `GET|PUT /api/sync/files` implement a content-addressed delta; the
same `mt remote sync` works CLI↔server and server↔server. Default source scope is `pipelines/**`,
`mt.json`, transitive local imports, and relative `jsonl://`/`md://` `.from(...)` inputs. `.env*`,
vault/KeePass/secrets stores, `.git/`, `node_modules/`, `dist/` and `.mt/` never travel; the remote
resolves its own secrets. Caps: 20 MB/file, 64 MB/request, 500 MB/project. Writes are atomic.

```jsonc
// mt.json
{ "remote": { "url": "http://gpu-box:7777", "tokenRef": "env:MT_SERVE_TOKEN",
              "projectId": "my-book", "sync": { "include": ["pipelines/**", "chapters/**"],
              "exclude": ["tmp/**"], "maxFileBytes": 20971520 } } }
```text

- `--push` (default) sends sources; `--pull` sends target outputs + `.mt/runs/<runId>/` (pass
  `--run` for one run). `--prune` deletes removed files; `--force` overwrites a both-changed file.
- Last successful hashes live in `.mt/remote/<projectId>.sync.json`; the server mirror is
  `<serveRoot>/.mt/remote/<projectId>/` (traversal, symlink and protected paths rejected).
- The CLI checks `/api/health.version` (exact major.minor) and `syncVersion: 1`;
  `--allow-version-mismatch` overrides only the version check.
- Deferred: `remote.sync.mode: "git"` and `--install` (remote `scripts.install`).

### Remote run (T204)

`mt run <pipeline.ts> --remote [url]` and `mt resume <runId> --remote [url]` execute on a remote
`mt serve`. `--remote` without a URL uses `mt.json remote.url`; `--token-ref` takes `env:NAME`,
`vlt:`/`keepass:`/`secrets:` (never plaintext argv). Plain `mt run` stays local.

Lifecycle: health/version/capability preflight → T203 source push → `POST /api/runs/start` with
`projectId` + relative pipeline path → SSE `/api/runs/:id/events?stream=true` into the local
`DuplexLogger` (`Last-Event-ID` byte offsets on reconnect) → artifact pull every 5 s and once at the
terminal state → local `.mt/runs/<runId>/` mirror + target outputs. `done`/`paused` exit 0, `failed`
exit 1. First Ctrl+C posts `/pause` and exits after acknowledgement; second detaches. The CLI prints
`Resume: mt resume <id> --remote <url>`.

Server: optional `projectId` resolves the root to `<serveRoot>/.mt/remote/<projectId>/` with
traversal confinement; one active run per project id (`409` duplicate); `GET
/api/runs/:id/artifacts` returns the output manifest (target outputs + `.mt/runs/<id>/`). Uploading
a pipeline is remote code execution as the serve user: token-protect it, use an SSH tunnel/TLS, and
send only trusted projects. Secrets are never synced; the remote resolves its own vault/env.

### Worker mode (T205)

`mt worker --main <url>` is the dial-out side: no inbound port is needed. It registers with
`POST /api/workers`, mirrors the main project source scope (`GET /api/sync/manifest|files?scope=project`)
into `.mt/worker/<mainId>/`, and holds `GET /api/workers/:id/signals` (SSE with `Last-Event-ID` replay;
`?wait=25` long-poll fallback). Signals: `project-changed`, `run`, `resume`, `pause`, `cancel`, `drain`.

- Main `POST /api/runs/start` with `worker: "<id>"` or `tags: ["gpu"]` mints the run id, creates a
  main-side `.mt/runs/<id>/` record and sends `run {runId, pipeline}`. `mt run <p> --on <worker>
  --remote <main>` / `--tags a,b` does this from the CLI and follows the main SSE stream.
- The worker spawns `mt run <pipeline> --run-id <id> --report-to <mainUrl>` in the mirror, one child
  per run up to `--max-runs` (default 1); `--allow-pipeline` (default `pipelines/**`) gates paths.
  The child reports NDJSON batches to `POST /api/runs/:id/events`; main appends to its own
  `events.jsonl` and mirrors `state.json`, so `mt ls runs`, `mt inspect`, webui and TUI are unchanged.
- Child crash => run `failed`, worker survives. No heartbeat for 60 s (`MT_WORKER_TTL_MS`) => worker
  `lost`, its active runs `paused` (resumable, never silently failed). `drain` finishes active runs,
  then exits 0. The bearer token comes from `--token-ref`; children receive it only via
  `MT_WORKER_MAIN_TOKEN`, never argv.
- Worker outputs stay in the worker mirror in phase 1; only run state/events are mirrored to main.

### Live UI feed (T441)

The admin UI's run data arrives over one multiplexed feed instead of per-view polling. Two routes
share one monotonic event cursor, so a browser behind a proxy that drops or buffers SSE keeps
updating with no lost and no duplicate events:

- `GET /api/live/events` — `text/event-stream`; first frame is the current snapshot (or the replay
  after `Last-Event-ID` / `?since=`), then live snapshots; a `: heartbeat` comment every
  `MT_LIVE_SSE_HEARTBEAT_MS` (15000) keeps Cloudflare-class proxies from idling it out; sent with
  `no-cache, no-transform` and `X-Accel-Buffering: no`.
- `GET /api/live/poll?since=&wait=` — the long-poll twin; answers with buffered events, else the next
  event, else an empty batch after `wait` seconds (ceiling `MT_LIVE_POLL_WAIT_MS`, 25000). A `since`
  the server cannot replay returns the current snapshot plus the server's own (lower) cursor.
- Payload is an absolute snapshot of `.mt/runs` on topic `runs`: `{ id, state, started, rev }`, where
  `rev` is the `mtimeMs:size` fingerprint of `state.json`, `events.jsonl` and `logs/` — a view
  refetches only when that run's files moved. One shared ticker per serve root publishes only on
  change, every `MT_LIVE_WATCH_MS` (1000), and exists only while a client is subscribed.
- Both routes take `?topics=a,b`, sit behind the usual serve bearer token, and reject non-GET with 405.
- The client ladder is `sse -> poll -> offline` (`packages/components/src/lib/transport/`): the tier
  is sticky per session, an upgrade probe runs next to the poll loop, and views keep their own
  timers only at `offline`. There is no WebSocket tier. Dev docs: `docs/steering/webui/live.md`.

### Tools registry screen (T376)

`GET /api/tools` → `{ schemaVersion: 1, tools, warnings }` feeds the admin UI Tools screen
(`packages/components/src/views/ToolsView.vue`): one row per tool used by a pipeline in `mt.json`
(`name`, `source`, `version`, `categories`, `description`, `cacheable`, `idempotent`, `args`,
`usedBy`), sorted by name, behind the usual serve bearer token. Same merge as `mt tools list --json`
minus the `@mt/tools` built-in barrel — the backend may not import that package, so a built-in is
listed only where a declared pipeline uses it. A pipeline module that throws while loading is named
in `warnings` and skipped, never a 500. Dev docs: `docs/steering/webui/tools-registry.md`.

### Filters registry screen (T378)

`GET /api/filters` → `{ schemaVersion: 1, filters, warnings }` feeds the admin UI Filters screen
(`packages/components/src/views/FiltersView.vue`): one row per resolvable `filter://` name, sorted by
name, behind the usual serve bearer token. `kind` says where the name comes from — `code`
(`defineFilter().register()`), `alias` (`defineFilterAlias()`) or `project` (`mt.json -> filters`, with
`binding: "builtin" | "module"` and, for a builtin, `target: "filter://<use>"`). Each row carries
`usage` (`filter://gt/<n>`, `filter://no-repetition?min=<number>`), the normalized `params` table
(`name`, `in`, `type`, `required`, `default`, `min`, `max`), `appliesTo`, `stateful` for a `.prepare()`
filter, `usedBy` (declared pipeline paths) and up to three copyable `examples` — the project's own
authored URIs first, then a generated URI checked with `resolveFilter()`. The screen lists the whole
process registry, so built-ins appear because `mt serve` imports `@mt/filters`; the backend itself may
not (import layers). A module that throws on import, a bad `filters` entry, or a used name nobody
registers lands in `warnings`, never a 500. Dev docs: `docs/steering/webui/filters-registry.md`.

### Explain a pipeline before running it

`mt explain <pipeline.ts> [--pipeline <name>] [--json]` imports the same runnable `mt run` would use
and prints:

- dataflow and per-step cardinality; step-effective retry/`onError` (pipeline/step values win over project fallbacks), tool-step `concurrency` (ordered `mapConcurrent`, output order preserved), cacheable/idempotent flags
  (cacheable tools later memoize under `.mt/cache/<hash>.json`; explain writes none);
- declared pipeline `envDefaults` (`defineProcess().config({ env })`; applied only when the key is unset in `process.env`/mt.json env) and the declared `mt.json` LLM pick (env `MT_LLM_TOOL`/`MT_LLM_MODEL` override it);
- nested `fork`/`subflow`/`batch` scopes and their checkpoint-node patterns;
- lifecycle hooks, state machine, event order/types and every run artifact path (`state.json`,
  `context.json`, `events.jsonl`, `run.log`, `logs/<stepId>.log`, `dead-letter.jsonl`, `artifacts/`);
- warnings for unresolved URI aliases, duplicate/default pipeline ids, and hand-built invalid steps.

It is read-only at the runtime level: the module is imported (top-level code runs), but no
`GlobalContext`, `.env` or vault is loaded, no Runner/source/tool/target/hook starts, and no run id or
`.mt/runs/<runId>/` directory is created. Import-time stdout is redirected to stderr, so `--json`
stdout is always one parseable JSON document. Markdown by default; `--json` is stable
(`schemaVersion: 1`). Run it from the project root: like `mt run`, it resolves `mt.json` and relative
URIs from the current working directory.

### Install `mt`

```bash
curl -fsSL https://raw.githubusercontent.com/gleb619/machinum-pipeline/main/docs/install.sh -o install.sh
sh install.sh --dry-run                         # read the plan first
sh install.sh --user-master-key                 # released binary -> ~/.local/bin/mt (verified sha256)
sh install.sh --docker --yes                    # wrapper around ghcr.io/gleb619/machinum-pipeline
sh install.sh --name mt-cli                     # Linux: avoid /usr/bin/mt (tape tool)
```text

Docker by hand: `docker run --rm -v "$PWD":/work -v ~/.mt:/home/mt/.mt ghcr.io/gleb619/machinum-pipeline run ./pipelines/p.ts`.
Never `sudo` the installer; never pipe it to a shell without reading it. Full guide: `docs/guiding/installation.md`.

### Install this skill into an agent folder

```bash
mt skill > .agent/skills/mt/SKILL.md      # stdout carries only the file; notices go to stderr
mt skill --install                        # -> .agent/skills/mt/SKILL.md (cwd)
mt skill --install --target claude        # .claude/skills/mt/SKILL.md
mt skill --install ~/proj/.codex/skills/mt  # explicit dir
mt skill --out ./SKILL.md [--force]       # atomic write, refuses to overwrite without --force
mt skill --path                           # skill-version and where the bundled copy came from
```text

Presets: `agents` (`.agent/skills/mt/`, default), `claude` (`.claude/skills/mt/`),
`codex` (`.codex/skills/mt/`), `opencode` (`.opencode/skills/mt/`). Re-run after upgrading `mt`.

## Secrets and vault

Hard rules:

1. NEVER put API keys in `mt.json`, pipelines, vault files, `.env` committed to git, logs or chat.
2. A vault `apiKey` / `apiKeys[]` is a reference only: `secrets:<name>`, `vlt:<name>` or
   `keepass:<title|uuid>`. Load keeps a plaintext entry and warns once; using it fails, and
   save rejects it. Every error names the entry.
3. Never pass passwords or secret values as CLI argument values where a file/stdin/prompt exists.
   Do not print `--reveal` output into transcripts.
4. Never commit `.mt/`, `vault.json`, `*.vault.json`, `*.kdbx`, `*.secrets.json`, `*.key`. `mt init` and
   `mt vault init` add these to `.gitignore`; verify with `git check-ignore -v .mt/master.key`.

Backends (`packages/core/src/secrets.ts` for `secrets:`; `packages/plugins/src/` for `vlt:` /
`keepass:`, plugged into core's resolver registry by `import '@mt/plugins'` — done by the `mt` CLI,
`mt serve`, the MCP server and the binary, so refs resolve everywhere; a program using `@mt/core`
directly must import it itself, or the ref stays raw and the run fails when the key is used):

| Ref | Backend | Config |
|---|---|---|
| `secrets:<name>` | built-in AES-256-GCM store (default) | `MT_SECRETS_PATH`, `MT_SECRETS_PASSWORD(_FILE)` or master key file |
| `vlt:<name>` | external `vlt` CLI (`@mt/plugins`) | `MT_VLT=false` disables |
| `keepass:<title\|uuid>` | KeePass `.kdbx` (`@mt/plugins`) | `MT_KEEPASS_PATH`, `MT_KEEPASS_PASSWORD(_FILE)`, `MT_KEEPASS_KEY_FILE`; `MT_KEEPASS=false` disables |

Breaking rename (skill 1.52.0, T229): the built-in store backend changed its whole vocabulary to
`secrets` — ref prefix, `MT_SECRETS_*` env vars, default store `~/.mt/secrets.json`, and the
`mt vault secrets-*` subcommands. Nothing reads the old names: rewrite refs as `secrets:<name>`,
point `MT_SECRETS_PATH` (or the master key file) at the renamed store, rename
`*.secrets.json` vault files, and call `mt vault secrets-*`. An older store fails to open with
`"version" must be 3` (the rename changed the AES-GCM AAD strings), so run `mt vault secrets-init`
and add its secrets again. The old names are listed in `docs/plans/T229-*.md`.

Master key resolution (first hit wins): `MT_SECRETS_PASSWORD` > `MT_SECRETS_PASSWORD_FILE` >
`<project>/.mt/master.key` > `~/.mt/master.key` > public built-in default (only obfuscates, warns).
Existing install without a key: `mt vault master-key generate --rekey` (add `--user` for the global one).
CI/Docker: mount a secret and set `MT_SECRETS_PASSWORD_FILE`; never bake a key into an image. The
Docker image generates `$MT_HOME/master.key` on first run (needs a persistent `~/.mt` mount).

```bash
mt vault list | show <name> [--reveal] | rm <name> | path | init
mt vault add or --provider openrouter --models a,b --default-model a   # key via hidden prompt; stored as secrets:or, only the ref hits vault.json
mt vault master-key generate [--user] [--path <f>] [--force] [--rekey] | status | show-path
mt vault secrets-init | secrets-add <name> [--secret v] [--kid k] | secrets-list | secrets-status
mt vault secrets-rekey [--new-password-file f]          # change master password
mt vault secrets-rotate <name> [--value-file f]          # replace a secret value, ref stays valid
mt vault secrets-keyring generate|add|list|use|retire|rm|rotate [--kid k] [--reencrypt] [--force]
mt vault keepass-init | keepass-add <title> --secret v | keepass-list | keepass-status
mt vault vlt-install | vlt-status
```text

`mt vault add --user` targets `~/.mt/vault.json`; default is `<project>/.mt/vault.json`; `MT_VAULT=<path>`
overrides both. Load order is the user vault, then `<dir>/.mt/vault.json` from the git top-level down to the
run root (nearer wins), so a sample run finds the repository vault. Project entries override user entries by
name. Entry names contain no `/`.
Losing `master.key` makes stored secrets unrecoverable.

### Use a vault entry for the LLM

```jsonc
// mt.json
{ "settings": { "llm": { "use": "vault://my-openrouter/openai/gpt-4o-mini" } } }
```text

`vault://<entry>[/<model>]` (alias `@vault/<entry>[/<model>]`). Model may contain `:` and `/`; it defaults
to the entry's `defaultModel`. Same via env `MT_LLM_USE` (mt.json wins). Refs resolve lazily at tool
call time, in memory only. The picked backend pins its provider next to the ref, so an entry of another
provider (e.g. a paid `openrouter` ref in `mt.local.json` while `MT_LLM_TOOL=ollama`) fails before any
request instead of silently re-routing.

### Use a vault entry for the agent

`mt agent` reads the entry named `agent` (`MT_AGENT_VAULT` overrides the name). No `llm.use` ref is
involved; the entry itself supplies `provider`/`baseUrl`/`defaultModel`:

```bash
mt vault add agent --provider ollama --base-url http://localhost:11434/v1 \
  --models deepseek-v4.1-flash:cloud,llama3.1:8b --default-model deepseek-v4.1-flash:cloud
MT_AGENT_MODEL=llama3.1:8b mt agent -p "summarize the declared pipelines"
```

Keyless endpoints (ollama) need no `apiKey`: a placeholder is registered with Pi for the process only.
For a paid provider add the key as a ref (`mt vault add agent --provider openrouter …`, which stores
`secrets:agent`), never plaintext. `baseUrl` defaults per provider (`MT_OLLAMA_URL` for ollama,
`MT_ROUTER_URL`+`/v1` for `router`), and a `router` entry lets the agent go through `mt router`.

## LLM backends and tests (mock)

One pick configures every LLM tool: env `MT_LLM_TOOL` (or `settings.llm.tool`) =
`mock` (default, offline) | `router` | `openrouter-free` | `openrouter-pool` | `ollama`.
`MT_LLM_MODEL`, `MT_LLM_PROVIDER`, `MT_LLM_BASE_URL`, `MT_ROUTER_URL` (default `http://localhost:7777`),
`MT_ROUTER_TOKEN`, `MT_SERVE_TOKEN` (admin API bearer; a non-loopback `mt serve --host` requires it),
`OPENROUTER_API_KEYS` (comma pool), `MT_OLLAMA_URL` also apply.
Before the first request, `openrouter-free` / `openrouter-pool` run a quota pre-flight:
`GET /api/v1/key` per key, then `ok` (one key covers the run), `shard` (the pool total covers it),
or a refusal naming the shortfall. `MT_QUOTA_EXPECTED_REQUESTS` sets the expected request count
(default `1`); `MT_QUOTA_GUARD=0` skips the check (offline / mock runs never reach it).
`MT_INGEST_PARENT` (internal) puts a spawned `hs://` source in child mode: it registers its ingest
path with the parent `mt serve` (`POST /api/ingest/register`) instead of binding the declared port.

Scored candidates (`MT_SCORED=1`) fan one block prompt out to N backends and keep the best reply.
The candidate list is config, not code: `settings."llm.candidates.<stage>"` in `mt.json` /
`mt.local.json` (env `MT_CANDIDATES_JSON` is a full-JSON override), entries
`{ "tool": "router" | "ollama", "model"?, "baseUrl"?, "use"? }` — references only (vault `use`
refs, `/v1` base URL; inline keys are rejected; a paid router id needs `MT_ALLOW_PAID=1`).
`MT_SCORED_MAX_CANDIDATES` (default 2, cap 3), `MT_SCORED_MIN_GAP`, `MT_SCORED_TIMEOUT_MS` tune
the fan-out; the sample's `check-llm` lists and probes every configured candidate.

Offline pipeline for tests:

```ts
import { definePipeline, defineProcess } from 'mt'
import { createSummaryTool, mockLlm } from 'mt/tools'
import 'mt/waypoint'

export default defineProcess()
  .install(mockLlm({ source: (req) => `mock: ${req.messages.at(-1)?.content}` }))
  .config({ env: { MT_CHUNK_SIZE: '40' } }) // pipeline-scoped env defaults; real process.env always wins
  .pipeline(definePipeline().from('jsonl://./input.jsonl').use(createSummaryTool()).to('md://./out'))
```

`defineProcess().config({ env })` sets pipeline-scoped env defaults (e.g. split defaults for
`chunkSplit`): the Runner applies them to the run env only for keys not already set in
`process.env` or the mt.json env.

`MT_LLM_TOOL=ollama mt run ...` runs the same file against a real backend. Run offline smoke tests with
`mt router --mock` (no keys, no network). An explicit `call`/`translate` argument on a tool beats everything.

## Grammar checking (self-hosted LanguageTool)

Two tools in `mt/tools` wrap a local LanguageTool server; nothing leaves the host.

- `languagetoolInstall` (`languagetool-install`) — writes a `docker-compose.yml` with a
  loopback-bound `languagetool` service (pinned image, `Java_Xms`/`Java_Xmx`/`mem_limit`), optionally
  pulls the image / runs `docker compose up -d`, then waits for `GET /v2/languages`. Returns
  `{ ok, baseUrl, image, languageCount, composePath, error? }` and records `languagetoolServer`.
- `languagetoolCheck` (`languagetool-check`) — chunks the text, calls `POST /v2/check`
  (form-urlencoded) per chunk, maps matches to global offsets and returns a read-only report
  `{ source: 'languagetool', checker, summary, issues }`; records `languagetoolIssues`. Options:
  `reportPath` (atomic JSON), `maxChars`, `overlap`, `concurrency`, `language`, `level`.

Env: `MT_LT_URL` (default `http://127.0.0.1:8010`), `MT_LT_LANGUAGE` (`en-US`), `MT_LT_LEVEL`
(`picky`), `MT_LT_MAX_CHARS` (`15000`), `MT_LT_CHUNK_OVERLAP` (`300`), `MT_LT_TIMEOUT_MS` (`120000`),
`MT_LT_CONCURRENCY` (`1`), `MT_LT_IMAGE` (pinned tag), `MT_LT_DISABLED_RULES`,
`MT_LT_DISABLED_CATEGORIES`. The input text is never modified.

## Remote browser translation

`browserTranslate` can use a long-lived Chrome worker on another machine. The worker is the Node
`mt-browser-translate` bin (needs `playwright-core` + Chrome; not the single-file binary):
`mt-browser-translate --host 127.0.0.1 --port 8787 --token-file <file>`.
On the main machine: `ssh -N -L 8787:127.0.0.1:8787 user@remote`, then set
`MT_BROWSER_TRANSLATE_URL=http://127.0.0.1:8787` and `MT_BROWSER_TRANSLATE_TOKEN=<token>` (or pass
`remoteUrl` / `remoteToken` / `remoteRetries`). `browserTranslate` picks remote lazily and records
`transport: 'remote'` in its variable. Prefer env or `--token-file`; never put a real token on the CLI.
`hs://` is ingest-only (`POST` -> `{ received: true }`) and cannot return translations; router
`/api/translate` is an LLM-paid backend, not Chrome. Guide: `docs/guiding/remote-browser-translate.md`.

## Tunable constants (`constants` overrides)

Text-processing tuning constants (chunk targets, reserves, concurrency, verification thresholds —
export names from `@mt/core`, e.g. `DEFAULT_CHUNK_TARGET`, `SERIES_SPLIT_TARGET_CHARS`, `DEFAULT_MAX_TOKENS`,
`DEFAULT_OUTPUT_RESERVE`, `DEFAULT_CHUNK_CONCURRENCY`, `MIN_CYRILLIC_RATIO`, `MAX_UNTRANSLATED_SHARE`,
`STAT_FREQ_MAX_NGRAM`, `STAT_FREQ_MIN_WORD_LENGTH`, `STAT_FREQ_TOP_K`, `GLOSSARY_CHUNK_MODE`,
`GLOSSARY_MIN_COUNT`, `QUALITY_SOURCE_URI`, `QUALITY_CHAPTERS_SUBDIR`)
resolve per call, first defined wins:

1. per-call `constants` variable on the Exchange: `setVariable(ex, 'constants', { DEFAULT_CHUNK_TARGET: 250 })`
2. mt.json `settings.constants.<NAME>` (flat key): `{ "settings": { "constants": { "DEFAULT_CHUNK_TARGET": 250 } } }`
3. env `MT_CONST_<NAME>` (`MT_CONST_DEFAULT_CHUNK_TARGET=250 mt run ...`)
4. built-in constant

An invalid value throws an error naming its source (`variable constants.DEFAULT_CHUNK_TARGET`,
`settings.constants.DEFAULT_CHUNK_TARGET`, `env MT_CONST_DEFAULT_CHUNK_TARGET`); an absent value falls
through. An explicit tool-factory option (e.g. `chunkSize`) still beats the chain.

## Run lifecycle, events, resume

`pending -> running -> done | failed`; Ctrl-C is `running -> paused -> resumed -> running`, and
`mt resume` re-runs a failed/paused run. `checkpoint` is a legal transition target but the current
Runner never enters it. `paused -> done` is illegal.

- Order per event: run-level events write `state.json` + `context.json`, then append `events.jsonl`,
  then notify listeners. `step-done` appends `events.jsonl` then notifies listeners; its checkpoint
  persist is scheduled/coalesced (not before the event).
- Event types: `started`, `step-done` (with `stepId`; a `filter` step adds
  `stats: { filter, kept, dropped }`), `paused`, `resumed`, `done`, `failed` (with `error`).
- The checkpoint tree lives in `.mt/runs/<id>/state.json`; with the source cursor it is the resume
  source of truth. Resume keeps the run id and emits no new `started`.
- File writes are atomic (temp then rename); safe to kill the process.
- Logs: text mode is one markdown-safe line (`<ISO-ms> [LEVEL] msg[ {meta}]`); `mt run`/`mt resume`
  accept `--json`/`--jsonl` for `{ ts, level, message, meta? }` JSONL in console, `run.log` and
  `logs/<stepId>.log`. The format reaches the Runner and the process-wide `log()`, so engine, tool,
  source and target lines parse as JSONL too; `run.log` itself holds only CLI lifecycle lines.
  With `--remote`/`--on` the run executes in another process, so its `run.log` and step logs keep
  that host's format (text unless it was started with `--json`); only the local console is JSONL.
- Incremental targets (`jsonl://`, `md://`, `chapter://`, `schema-doc://`, `book://`,
  `review://`, `console://`, `void://`) flush each envelope, fsync where the sink supports it, and report how
  many envelopes they committed. The persisted source cursor counts source items and stops after
  the last item whose outputs all committed (the runner maps the committed write count through
  each output's source span). On resume the target truncates its run-scoped staging file to the
  durable write count (`TargetContext.resumeWrites`, not the source cursor — the two differ after
  a fan-out) and appends, so pause / crash / `mt resume` neither loses nor duplicates output.
  Targets that publish only on close (`batch://`, entity buffers, `ephemeral://`) report no count
  and replay instead.
- Watch live: `tail -f .mt/runs/<id>/events.jsonl`, `mt inspect <id>`, or `mt serve` (`GET /api/runs`,
  SSE at `/api/runs/<id>/events?stream=true`; the UI itself uses the multiplexed `api/live/*` feed —
  SSE with a long-poll fallback, see "Live UI feed (T441)").

### Named events — the process-wide bus

One bus per process (`mt` / `@mt/core`): pipelines talk to each other through named channels,
without knowing that the other pipeline exists.

```ts
import { emitEvent, subscribeEvent } from 'mt'

emitEvent('chapterReady', { chapter: 3, title: 'The Quiet Harbour' })
const off = subscribeEvent('chapterReady', (event) => log.info('got', event))
```

- `BusEvent` = `{ type, ts, runId?, stepId?, error?, payload? }`.
- Inside a run `emitEvent()` carries the run id and marks that run as an **emitter** of the channel.
- A subscriber first gets the channel's history (the last 100 events), then the live ones.
- A channel closes when **every** run that published on it has ended (`done`/`failed`) — that is
  what ends an `events://` subscriber of a custom channel. Publishing again reopens the channel.
- A subscription to a **lifecycle** event (`events://started`) ends with the last *other* run of the
  process — a lifecycle subscriber can never wait for its own `done`.
- A failing subscriber is logged, never propagated to the publisher.
- `.from('events://chapterReady')` yields `{ id, item: BusEvent, meta: { eventName, eventTs, eventRunId } }`.
- `.to('emit://chapterReady')` is the built-in publisher: one custom event per envelope, `item` as the payload by default (`?payload=meta|envelope|items`). It needs no `.tap()`; the matching subscriber is `events://chapterReady`.
- Publisher and subscriber must share a process (one `defineProcess([...]).parallel(true)` or one
  `mt run`) — the bus is not shared across processes.

## Common errors

| Symptom | Cause | Fix |
|---|---|---|
| `mt` prints tape usage | `/usr/bin/mt` shadows the binary | use `mt-cli` or the full path |
| URI scheme not resolved | missing `import 'mt/waypoint'` | add the side-effect import |
| `unknown filter 'x' — registered filters include …` | name not in the filter registry | in a bare `@mt/core` library process import `@mt/filters` (or `mt/filters`); builtins are registered by the `mt` CLI/umbrella automatically; alternatively declare `filters.<name>` in `mt.json` or register it with `defineFilter()` |
| `.filter(cb): expected a predicate function` | named filter passed to `.filter()` | use `.subflow('filter://odd')`; `.filter()` takes a predicate only |
| `filter 'gt' requires parameter 'n'` / `has no option 'k'` | `filter://` URI params do not match the declaration | fix the URI (`filter://gt/5`, `filter://no-repetition?min=8`); see `pnpm filters` |
| `filters.<name>.use: unknown filter '…'` | mt.json `builtin` binding naming something that is not a builtin or registered filter | the entry point must import the builtin set (`mt` CLI/umbrella do); check the name via `pnpm filters` / `mt tools`, or register a custom filter in code or via a `kind: "module"` entry |
| `pipelineId mismatch` on resume | pipeline `id` changed | restore the id, or start a new run |
| resume says no pipeline file | run predates recorded `pipelineFile` | `mt resume <id> <pipeline.ts>` |
| `apiKey ... plaintext` rejected on use | raw key in vault | `mt vault add --api-key` (moves it to `secrets:`) or use a ref; load only warns |
| `has unresolved secret ref "vlt:…" / "keepass:…"` on use | the process never imported `@mt/plugins`, or `MT_VLT`/`MT_KEEPASS=false` disabled the backend | in a bare `@mt/core` library process add `import '@mt/plugins'` (or `mt/plugins`); the `mt` CLI/serve/mcp/binary register it already |
| warning about built-in default password | no master key | `mt vault master-key generate --rekey` |
| cannot decrypt a stored secret | wrong/lost master key or removed `kid` | restore `master.key` / `MT_SECRETS_PASSWORD`; check `mt vault secrets-status` |
| `vlt` session expired | vlt locked | `vlt login`, retry |
| 401 / 429 from LLM | keys missing or pool exhausted | check vault refs, `OPENROUTER_API_KEYS`, router status |
| missing package in the standalone binary | binary has no project `node_modules` | install deps next to the pipeline; native addons (`.node`) are unsupported |
| port busy | `mt serve` default taken, or `hs://` collides with a foreign process | `--port <p>` / `--port 0`; `hs://` shares `mt serve` on the same `host:port` |
| `mt serve` refuses a non-loopback host | no admin-API token | `MT_SERVE_TOKEN`, `--token-ref <ENV_OR_REF>`, or bind `127.0.0.1` |
| `401 {"error":"Unauthorized"}` from `mt serve` | missing/wrong bearer token | send `Authorization: Bearer <secret>`; `GET /api/health` is open |
| sync conflict / both sides changed | remote diverged from the last-synced hash | inspect the reported paths, reconcile, then `--force` only if the local copy is the intended winner |
| `Remote mt version ... incompatible` | major.minor differs | install the same `mt` line on both ends, or `--allow-version-mismatch` for a deliberate one-off |
| `No vault entry "agent" for the mt agent` | `mt agent` has no endpoint | `mt vault add agent --provider ollama --base-url http://localhost:11434/v1`, or set `MT_AGENT_VAULT` to an existing entry |
| `The mt agent needs the optional dependencies …` | Pi not installed (npm without optionals), or the single-file binary (never bundles and cannot load Pi) | install `@mariozechner/pi-coding-agent` + `pi-ai` in a Node install; use the docker dev stack (`mt-web`) for the agent |
| behaviour matches old code | stale `mt` binary | rebuild/upgrade the binary |

## Do / Don't

Do:

- Use `mt explain <pipeline.ts>` to inspect the declared flow, effective policy and output paths before a real run.
- Use `mt info` to check the effective config and state-dir size before/after runs.
- Use `mt doctor` before the first real run (add `--probe` to test the backend) to catch an
  unresolved vault ref or a missing model before a long pipeline starts.
- Read `mt.json` and an existing pipeline before writing a new one; copy its imports.
- Keep pipelines deterministic and idempotent; use `cacheable` tools for LLM-heavy steps.
- Test offline first (`MT_LLM_TOOL=mock` or `mockLlm`), then switch the backend by env.
- Prefer URI aliases in `mt.json` so output locations are retargetable.
- After a failure, `mt inspect <id>` then `mt resume <id>`; do not delete `.mt/runs`.

Don't:

- Don't hand-edit `.mt/runs/*/state.json` (it holds the checkpoint tree).
- Don't print, log, commit or echo secrets, master keys, `--reveal` output or `.env` contents.
- Don't add `.flatMap` or the split/batch `.subflow(...)` forms casually: they change cardinality for every later step.
- Don't run `mt serve` bound to a non-loopback host without `MT_SERVE_TOKEN`/`--token-ref`, or `mt router` without `MT_ROUTER_TOKEN`.
- Don't assume a flag exists: run `mt <command> --help` when unsure.
