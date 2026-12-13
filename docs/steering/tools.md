# @mt/tools

← [Architecture](../guiding/architecture.md)

Path: `packages/tools/`

**Package ownership (hard rule).** Reusable `defineTool()` implementations live only here, in
`packages/tools/src`. Samples may keep tiny one-off glue; anything reusable (including a glossary index, stats
or book-stage helper) is promoted here with tests and docs. Enforced by `pnpm lint:ownership`
(`scripts/package-ownership.test.ts`).

Chapter processing tools for validation, translation, schema extraction, and formatting. All tools are `defineTool()` instances exported from `src/index.ts`. Tools operate on `Exchange<Chapter>` or domain-specific payload types.

**Exchange contract.** A tool receives `Exchange<I>` and returns `Exchange<O>` *derived from the input*
(`withItem(ex, out)`, `setVariable(s)`, `pushVariable`) so `id`, `meta` and `variables` propagate - never
rebuild `{ item, meta }` and never `{ ...ex, item: x }` (use `withItem`: it pushes the `item` variable and keeps the previous payload as `oldItemOf(ex)`; there is no `ex.item` field - read it with `itemOf(ex)`). `meta` stays identity-only (`chapterId`, `chapterNum`, `lang`, ...); everything a
tool computes (`summary`, `tokenCount`, `glossary`, `llm` config, `mdOutputs` write intents, ...) is a
**variable** of the same name, exported as a `VAR_*` constant where the module owns it. Entries below that say
"`X` variable" are read/written with `getVariable(ex, 'X')` / `setVariable(ex, 'X', v)`; per-envelope config
variables (`llm`, `prompts`, `context`, `schemaDocLlm`) also accept the legacy `meta.<name>` as a read fallback.

**Persistence.** Put anything that must survive pause/resume/dead-letter in a variable; `meta` is in-flight
only and is not written to dead-letter entries or `jsonl://` targets. Ephemeral variables are in-flight too.

## Staging built-in tools (`wrap()` chains)

Multi-phase built-in tools run `invoke` as a `wrap()` chain of named `defineStage()` stages (`@mt/core`),
which makes the phases **inside** a tool interceptable: metrics (`stepType: 'stage'`) and checkpoints land
per stage instead of only between tools. Custom/user tools stay on plain `defineTool`.

- Build the chain per invoke with `toolStageChain()` (`src/core/stage-chain.ts`): it attaches
  `stageMetricsInterceptor` to `ctx.run.metrics` and is a no-op when a context carries no recorder.
  Interceptors live on the chain object, so a chain cached on the tool would mix every run's identity
  into every stage event.
- Stages are plain immutable values, so they are built once (module level or factory scope); each takes
  `(payload, ctx)` and returns the next payload. No early exit — a gate sets a flag that later stages
  pass through (`series-split`: `plan` denies, `partition` yields nothing).
- A failing stage throws `StageError` (`chain`, `stage`, `index`, `path`, original as `cause`); the
  runner's retry duck-typing reads `retryable`/`retryAfterMs` through it. A stage error that carries
  `retryable`, `feedback` or `status` keeps its identity: `toolStageChain()` rethrows the original
  error after it records the stage event. Tools that record a failure into a variable unwrap with
  `stageErrorMessage()` so their output is unchanged.
- Staged: `token-splitter`, `series-split` (`normalization/text-splitter.ts`), `chunk-split`,
  `chunk-clean` (`normalization/token-splitter.ts`), `split-chapter`, `write-split-outputs`,
  `chapter-part-splitter` (`normalization/chapter-split.ts`).
- Staged in `modification/`: `write-summaries`, `write-titles`, `tag-with-glossary`
  (`book-outputs.ts`), `preprocess-chapter`, `write-preprocess-report` (`preprocess.ts`),
  `schema-doc-build` (`schema-doc.ts`), `batch-title-translator` (`batch-title-translator.ts`),
  `git-stage`, `git-reset`, `git-commit` (`git-tools.ts`), `md-formatter` (`md-formatter.ts`),
  `to-markdown` (`to-markdown.ts`), `chapter-doc-build`, `chapter-doc-emit` (`chapter-doc.ts`),
  `book-compiler-build`, `book-compiler-validate` (`book-compiler.ts`), `analyze-outputs`
  (`analyze-outputs.ts`), `translate-outputs` (`translate-outputs.ts`), `proofread` (all flavours
  share one chain, `proofread.ts`), `title-translator:assemble`,
  `paragraph-translator:translate`/`:assemble` (`chapter-translator.ts`), `browser-translate`
  (`browser-translate/tool.ts`). Every one of these chains records its own per-stage metrics row.
- LLM gates (`core/llm-gate/factory.ts`) run their slots as stages `prepare` (prompt assembly) ->
  `fit` (context build) -> `call` -> `parse` (parse/validate) -> `emit`. This covers `llm-gate`,
  `chat-completion`, `run-prompt`, `ollama` and `translate-text`. A `.with()` slot swap stays staged.
- The chunked runner `runChunkedText()` (`core/chunk-processor.ts`) runs `budget` -> `split` ->
  `process` (the per-chunk loop) -> `result`. It records stage events when the caller passes `ctx`,
  `exchangeId` and `chainName`.
- Tests: `src/core/stage-chain.test.ts`, `src/normalization/text-splitter.stages.test.ts`,
  `tests/md-formatter.test.ts`, `tests/llm-gate-stages.test.ts`,
  `tests/chunk-processor-stages.test.ts`. Core API: [core/wrap.md](core/wrap.md).
**Stage chains.** A tool whose work is a sequence of named checks runs them through core `wrap()` /
`defineStage()` (`verification/stage-chain.ts` → `runToolStages`): each check gets its own
`stepType: 'stage'` metric row and a failure names the stage in `StageError`, while declared domain
errors keep their identity. Stages never touch the envelope; the Exchange boundary stays in `invoke`.
Pattern + verification stage names: [tools/patterns.md](tools/patterns.md),
[tools/core.md](tools/core.md).

## Preference data provenance (T259)

`MT_SCORED=1` fan-out calls append one `.mt/scored-candidates.jsonl` line per scored call
(`normalization/scored-stage-report.ts`): `stage`, `chapter`, `promptHash`, the exact `prompt`,
every candidate row with its raw `content`/`score`, `winner` and `scoreGap`. The report is the
only place a reply is kept after the winner is chosen, so it is also the training-data source:
an offline export (the sample's `scripts/export-preference-pairs.ts`) reads it, keeps pairs with
`scoreGap >= 0.10`, drops identical replies and dedupes by `promptHash + chosen`, then emits
`{ schema: 1, stage, chapter, system, user, chosen, rejected, scoreGap, models }` for the
SFT/DPO pipeline. The export never runs inside a pipeline, so the scorer cannot see the training
labels and a report cannot be influenced by them.

## Sections

- [catalogue](tools/catalogue.md) — tool catalogue and programmatic aliases
- [core](tools/core.md) — chapter validator/doc, book compiler, schema-doc, translate-text
- [modification](tools/modification.md) — stats, translation prompts, git tools
- [llm](tools/llm.md) — chapter translator, browser-translate, OpenRouter/Ollama backends
- [utilities](tools/utilities.md) — md-formatter, fs, docker-compose, LanguageTool, splitters
- [llm-toolkit](tools/llm-toolkit.md) — resolve-constants, counters, LLM toolkit, config/prompt precedence
- [patterns](tools/patterns.md) — key patterns (incl. staging a tool with `defineStage()`/`wrap()`), tests, dependencies
- [tl-index](tools/tl-index.md) — TL index (planned-tool spec)
- [implemented](tools/implemented.md) — implemented tool index (TL201+), eval harness, book-stage tools, sample-stage tools

## Constants

Static module-level values live in [`src/constants.ts`](structure.md#per-package-constantsts).
`LanguageTool` defaults and resolved tuning constants already live there; add new shared
defaults to the matching section instead of declaring them in a tool file.
