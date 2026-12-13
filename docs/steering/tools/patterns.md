# Tools — key patterns, tests, dependencies

> Part of [the tools steering doc](../tools.md).

## Key Patterns

**Tool signature:**

```typescript
export const myTool = defineTool<Input, Output>({
  name: 'my-tool',
  version: '1.0.0',
  description: 'Tool purpose in Markdown.',
  async invoke(env, ctx) {
    // transform itemOf(env); withItem pushes the payload and keeps the previous one as oldItemOf
    return withItem(env, result)
  },
})
```

**Composable tools / overridable parts** (`md-outputs.ts`, core `defineComposableTool`):

```typescript
export const myDoc = defineComposableTool({
  name: 'my-doc', version: '1.0.0', description: '...',
  slots: {
    build: myBuildTool,                                        // pure: variables -> markdown
    emit: mdOutputEmitter({ name: 'my-doc', subdir: 'x', filename: (m) => `c${m.chapterNum}.md` }),
  },
})
// pipeline author: reuse build, replace emit (any Tool or fn); original stays intact
.use(myDoc.with({ emit: mockEmit }))
```

`appendMdOutput(ex, entry)` is the shared non-mutating `mdOutputs` variable append; `mdOutputEmitter` supports `when()` to skip.
New tools that write md should expose `build`/`emit` slots instead of hardcoding both. Tests: `tests/composition.test.ts`.

**One numbered chapter per envelope — no emitter.** Read the book through the `chapter://` source,
which stamps `meta.chapterNum` at read, and let the `md://` directory target name files from it:

```typescript
definePipeline({ id: 'extract-en' })
  .from('@book2')           // mt.json uris: { "book2": "chapter://../../books/book2" }
  .to('@en')                // mt.json uris: { "en": "md://./chapters/en" }
```

Use `mdOutputEmitter` only when the target root must receive extra files beyond the chapter
itself (schema docs, indexes, per-chapter sidecars).

**Staging a tool with `defineStage()` / `toolStageChain()`** (core API: [wrap stages](../core/wrap.md)):

A built-in tool whose `invoke` runs several sequential phases is written as a chain of small named
stages instead of one function body, so metrics, checkpoints and debugging can hook each phase
through `chain.intercept({ kind, fn })`. User-facing custom tools keep the plain `defineTool` API;
staging is an implementation detail of the built-ins.

```typescript
type DocBuilt = { env: Exchange<In>; doc: ChapterDocNode } // intermediate state, typed by alias
const frontmatterStage = defineStage('frontmatter', (env: Exchange<In>) => ({ env, ... }))
const buildStage = defineStage('build', (s: DocFields): DocBuilt => ({ ...s, doc: ... }))
const recordStage = defineStage('record', (s: DocBuilt) => setVariable(withItem(s.env, md), VAR_DOC, s.doc))

// Stages are immutable values: build them once.
export const chapterDocBuildStages = [frontmatterStage, buildStage, recordStage] as const

invoke: (env, ctx) =>
  toolStageChain<Exchange<In>, Exchange<Out>, ToolContext>(
    'chapter-doc-build',
    ctx,
    env.id,
    ...chapterDocBuildStages,
  )(env, ctx)
```

`toolStageChain()` builds the chain per invoke and attaches `stageMetricsInterceptor` to
`ctx.run.metrics` (a no-op when the context carries no recorder), so the chain self-records one
`stepType: 'stage'` row per stage.

Rules this repo follows (reference: `modification/chapter-doc.ts`, test
`packages/tools/tests/chapter-doc-stages.test.ts`):

- **The chain payload starts as the incoming `Exchange`** and the last stage returns the output
  `Exchange`; intermediate fields ride along in intersected aliases (`type Built = Fields & { doc: X }`).
  `C` is always `ToolContext`, forwarded unchanged.
- **Factory-created tools** thread what the instance owns through the chain input
  (`{ env, options }`, `{ env, layout }`, `{ env, translator, memo, concurrency }`) and pass `env.id`.
- **Build the chain per invoke**: interceptors (including the metrics one) live on the chain object,
  so a chain cached on the tool would mix every run's identity into every stage event. The stages
  themselves stay module level.
- **Skip/no-op branches live inside stages**, not around the chain call — a stage that returns its
  input unchanged still fires its hooks.
- **Export the stage list, never the chain**, from the source module only (tests import the stages;
  `src/exports/*` carries neither).
- **Envelope semantics must not change**: same `withItem` / `setVariable` order, same identity on the
  no-op path. A fallback that must survive a failing stage stays in `invoke` (`md-formatter`).
- Single-phase (`prepare → return`) invokes stay plain; `toolStageChain` is promise-based, so a tool
  whose sync public signature must stay sync (`readChapterDoc`) is not staged.

Staged so far: `chapter-doc` (build/emit), `book-compiler` (build/validate), `to-markdown`,
`md-formatter`, `analyze-outputs`, `translate-outputs`, `browser-translate`, `proofread` (all three
flavours share one chain), `chapter-translator` (paragraph `translate`/`assemble`, title `assemble`),
plus the T486 set `book-outputs`, `preprocess`, `schema-doc`, `batch-title-translator`, `git-tools`.
Audited as not needing a chain: `book-compiler-emit` and `paste-chapter-title` (one step per item),
`dataset-split` / `sft-triples` / `dataset-card` (one call into an already-tested pure helper, then
envelope bookkeeping), `slot-tools` / `title-packet` / `batch-packet` (the phases are separate
sub-tools already). `stat-translate-dict` runs as a stage in the core `llm-gate/factory.ts` chain.
**Stage chain inside one tool** (`verification/stage-chain.ts`): a validator that is really a sequence
of named checks runs them through core `wrap()` / `defineStage()`, so each check is measurable and a
failure is attributed to the check that produced it:

```typescript
const report = await runToolStages<Seed, Report>(
  { ctx, toolName: 'chapter-validator', exchangeId: env.id },
  'chapter-validator',
  itemOf(env),
  ...structureStages,
)
```

- Stages take and return plain data over `ToolContext`; the run's own envelope stays at the `invoke`
  boundary (per-envelope config reads, variables, which error to throw). A stage may derive an
  envelope only to delegate to a sub-tool (`chapter-pairs-linter`), never mutate the one in flight.
- The chain is built per invocation, so interceptor registration never accumulates across exchanges.
  `stageMetricsInterceptor` is registered only when `ctx.run.metrics` exists — with metrics off there
  is no timing and no events. Stage rows use `stepType: 'stage'` + `stagePath = chain/stage`.
- Declared domain errors (`LineParityError`, `StatProofreadError`, `LanguageToolError`) are rethrown
  unchanged at the chain boundary: engine retry policy reads `retryable`, LLM-gate retry prompts read
  `feedback`/`status`. Any other failure keeps the `StageError` attribution
  (`Stage 'chain/stage' failed: …`).
- Single-phase tools are left unwrapped (`forbiddenCharDetector`); a chain of one stage only adds
  noise. `runToolStages` is internal to `@mt/tools` — not re-exported from `exports/verification.ts`.

Tests: `src/verification/stage-chain.test.ts` (ordered `stagePath`, failing-stage attribution,
domain-error rethrow, no-recorder passthrough).

**OpenRouter pool** (`openrouter-pool.ts`):

- Round-robin across `OPENROUTER_API_KEYS` (comma-separated env var)
- 429 → marks key exhausted until TTL
- 402 → removes key permanently
- Pool recreates on TTL expiry

## Tests

Tests live in `packages/tools/tests/`:

- `docker-compose.test.ts` — compose generator: service presets, `include:` block, atomic write
- `languagetool.test.ts` — LanguageTool client (form-urlencoded request, error mapping), health,
  chunker offsets/overlap, issue mapping/dedupe, install tool with a stubbed docker runner
- `languagetool-check.test.ts` — check tool: report shape, global offsets, retry policy (503 retried,
  400 not), batch items, overlap dedupe, atomic `reportPath`
- `chapter-doc.test.ts` — unit tests for doc read/write
- `chapter-doc-stages.test.ts` — the staging pattern above: `before`/`after` hooks of both
  `chapter-doc` chains fire per stage (names, order, path, `ctx` identity, `startedAt`/`durationMs`,
  raw mid-chain outputs) and a failing stage surfaces as `StageError`
- `schema-doc.test.ts` — schema-doc format tests (`readDoc` / `writeDoc` round-trip)
- `schema/prompt-retry.test.ts` — `runPromptWithRetry` loop guard, retries and attempt budget
- `schema/tools.test.ts` — the five extraction tools against a stubbed router, fallbacks included
- `schema/summary-notes.test.ts` — `createNotesSummaryTool` against a stubbed router (mocked LLM): bundled prompts, strict bullet validator, retries, heuristic fallback
- `bundled-prompts.test.ts` — generated prompt module in sync with `prompts/*.md`, loads with the `prompts/` dir absent
- `schema/mock-router.ts` — shared `fetch` stub and chapter fixtures (helper, not a test file)
- `md-formatter.test.ts` — formatter output tests
- `translate-text.test.ts` — translation tests (requires `OPENROUTER_API_KEYS`)
- `translate-slots.test.ts` — composable translateText / titleTranslator / paragraphTranslator (slot swaps, mock translator)
- `llm-config|prompts|context|client|gate.test.ts` — LLM toolkit (mock transport, no network)
- `llm-install.test.ts` — process-level mock install: `mockLlm` provider, `resolveProcessLlm` precedence
  (explicit arg > `MT_LLM_TOOL` real backend > installed mock > default), invoke-time factory fallback
- `llm-sdk-transports.test.ts` — official-SDK adapters (vi.mock'd `openai` / `@anthropic-ai/sdk`): error mapping, retry-after, pool block/disable, lazy load, cache skip
- `llm-context-limits.test.ts` — model context-limit table matching + `MT_CONTEXT_LIMITS` overrides
- `llm-stream.test.ts` — gate `stream: true` delta aggregation, including through `createLlmClient`'s
  decorator chain
- `llm-decorators.test.ts` — streaming through `withTimeout` / `withLlmRetry` / `withCache` (abort, no retry
  after a delta, cache replay) and best-effort cache failures

The schema-doc tests stub `globalThis.fetch`, so they need neither a running router nor
`OPENROUTER_API_KEYS`; `translate-text.test.ts` is skipped unless that env var is set.

## Dependencies

`@mt/tools` depends on `@mt/core` for types and DSL builders. It does **not** depend on `@mt/waypoint` or `@mt/cli`.
