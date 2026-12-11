# Tools — implemented index, eval harness, book-stage tools, sample-stage tools

> Part of [the tools steering doc](../tools.md).

## Implemented tool index (TL201+)

IDs TL201–TL279 are allocated to implemented tools that had no clear match in the
TL001–TL116 planned-tool spec. The ID is stable per exported tool value; aliases share one
annotation. UC links point at [../guiding/uc.md](../../guiding/uc.md).

| ID | Export | Tool name | UCs | File |
|---|---|---|---|---|
| TL201 | `analyzeOutputs` | `analyze-outputs` | — | `modification/analyze-outputs.ts` |
| TL202 | `chapterDoc` | `chapter-doc` | — | `modification/chapter-doc.ts` |
| TL203 | `chapterDocEmit` | `chapter-doc-emit` | — | `modification/chapter-doc.ts` |
| TL204 | `chapterIndexer` | `chapter-indexer` | — | `normalization/chapter-indexer.ts` |
| TL205 | `chapterPairsLinter` | `chapter-pairs-linter` | UC057 | `verification/chapter-pairs-linter.ts` |
| TL206 | `chapterRecordMapper` | `chapter-record-mapper` | — | `normalization/chapter-record.ts` |
| TL207 | `chaptersToTitleInputs` | `chapters-to-title-inputs` | UC059 | `normalization/translation-stage.ts` |
| TL208 | `chunkClean` | `chunk-clean` | UC058 | `normalization/token-splitter.ts` |
| TL209 | `chunkSplit` | `chunk-split` | UC056 | `normalization/token-splitter.ts` |
| TL211 | `contextShrink`, `contextWindow` | `context-window` | — | `core/llm-context.ts` |
| TL212 | `forbiddenCharDetector` | `forbidden-char-detector` | UC057 | `verification/chapter-validator.ts` |
| TL213 | `heuristicSummaryTool` | `heuristic-summary` | — | `normalization/heuristic-summary.ts` |
| TL214 | `lineParityLinter` | `line-parity-linter` | UC057 | `verification/line-parity-linter.ts` |
| TL215 | `lineTextToMarkdown` | `line-text-to-markdown` | — | `normalization/chapter-record.ts` |
| TL216 | `llmGate` | `llm-gate` | UC033 | `core/llm-gate.ts` |
| TL217 | `markdownFormatter` | `markdown-formatter` | UC058 | `verification/chapter-validator.ts` |
| TL218 | `mdFormatter` | `md-formatter` | UC058 | `modification/md-formatter.ts` |
| TL219 | `metadataTool` | `metadata` | — | `normalization/schema/metadata.ts` |
| TL220 | `namedEntityTool` | `named-entity-recognizer` | — | `normalization/named-entity-recognizer.ts` |
| TL221 | `notesSummaryTool` | `summary-notes` | — | `normalization/schema/summary.ts` |
| TL222 | `ollamaTool` | `ollama` | UC063 | `core/ollama-tool.ts` |
| TL223 | `openrouterFree` | `openrouter-free` | UC061 | `core/openrouter-free.ts` |
| TL224 | `openrouterPool` | `openrouter-pool` | UC061, UC062 | `core/openrouter-pool-tool.ts` |
| TL225 | `paragraphTranslator` | `paragraph-translator` | UC060 | `modification/chapter-translator.ts` |
| TL226 | `proofreadPropertiesTool` | `proofread-properties` | UC058 | `modification/proofread.ts` |
| TL227 | `proofreadTool` | `proofread` | UC058 | `modification/proofread.ts` |
| TL228 | `proofreadXmlTool` | `proofread-xml` | UC058 | `modification/proofread.ts` |
| TL229 | `runPrompt` | `run-prompt` | UC033 | `core/openrouter-tool.ts` |
| TL230 | `schemaDocBuild` | `schema-doc-build` | — | `modification/schema-doc.ts` |
| TL231 | `schemaDocEmit` | `schema-doc-emit` | — | `modification/schema-doc.ts` |
| TL232 | `schemaDocWriter` | `schema-doc-writer` | — | `modification/schema-doc.ts` |
| TL233 | `seriesSplitTool` | `series-split` | UC056 | `normalization/text-splitter.ts` |
| TL234 | `statDict` | `stat-dict` | — | `normalization/stat-dict.ts` |
| TL235 | `statTranslateDict` | `stat-translate-dict` | — | `modification/stat-translate-dict.ts` |
| TL236 | `stubParagraphTranslateSlot` | `stub-paragraph-translate-slot` | — | `stubs/paragraph-slot.ts` |
| TL237 | `stubSchemaEmit` | `stub-schema-emit` | — | `stubs/emit.ts` |
| TL238 | `stubTitleTranslateSlot` | `stub-title-translate-slot` | — | `stubs/title-slot.ts` |
| TL239 | `stubTranslator` | `stub-translator` | — | `stubs/translator.ts` |
| TL240 | `termTagger` | `term-tagger` | — | `normalization/term-tagger.ts` |
| TL241 | `titleTranslator` | `title-translator` | UC059 | `modification/chapter-translator.ts` |
| TL242 | `tokenCounter` | `token-counter` | — | `normalization/token-counter.ts` |
| TL243 | `tokenCounterBatch` | `token-counter-batch` | — | `normalization/token-counter.ts` |
| TL244 | `tokenCounterBatchCached` | `token-counter-batch-cached` | — | `normalization/token-counter.ts` |
| TL245 | `toMarkdown`, `toMarkdownTool` | `to-markdown` | UC058 | `modification/to-markdown.ts` |
| TL246 | `unwrapMarkdownText` | `unwrap-markdown-text` | — | `normalization/chapter-record.ts` |
| TL247 | `browserTranslate` | `browser-translate` | — | `modification/browser-translate.ts` |
| TL248 | `bookCompilerBuild` | `book-compiler-build` | — | `modification/book-compiler.ts` |
| TL249 | `bookCompilerValidate` | `book-compiler-validate` | — | `modification/book-compiler.ts` |
| TL250 | `bookCompilerEmit` | `book-compiler-emit` | — | `modification/book-compiler.ts` |
| TL251 | `bookCompiler` | `book-compiler` | — | `modification/book-compiler.ts` |
| TL252 | `waitForFile`, `createWaitForFile` | `wait-for-file` | — | `core/wait-for-file.ts` |
| TL253 | `chapterDocLinter`, `createChapterDocLinter` | `chapter-doc-linter` | UC057 | `verification/chapter-doc-linter.ts` |
| TL254 | `sftTriples` | `sft-triples` | — | `modification/sft-triples.ts` |
| TL255 | `parallelPairs` | `parallel-pairs` | — | `normalization/parallel-pairs.ts` |
| TL256 | `datasetSplit` | `dataset-split` | — | `modification/dataset-split.ts` |
| TL257 | `datasetCard` | `dataset-card` | — | `modification/dataset-card.ts` |
| TL258 | `gitStage`, `createGitStage` | `git-stage` | — | `modification/git-tools.ts` |
| TL259 | `gitReset`, `createGitReset` | `git-reset` | — | `modification/git-tools.ts` |
| TL260 | `gitCommit`, `createGitCommit` | `git-commit` | — | `modification/git-tools.ts` |
| TL280 | `languagetoolInstall`, `languagetoolInstallTool` | `languagetool-install` | UC057 | `core/languagetool-install.ts` |
| TL281 | `languagetoolCheck`, `languagetoolCheckTool` | `languagetool-check` | UC057 | `verification/languagetool-check.ts` |
| TL287 | `extractSearchDoc`, `defineExtractSearchDoc` | `extract-search-doc` | — | `normalization/search-index.ts` |
| TL288 | `buildSearchIndex`, `defineBuildSearchIndex` | `build-search-index` | — | `normalization/search-index.ts` |

## Search index tools (T423)

Offline navbar/TUI search is backed by a JSON index that a pipeline builds — no bespoke indexer.
The tokenizer and stopword list are shared with `statFreq` (`normalization/tokenize-index.ts`:
`tokenizeIndexText()`, `INDEX_STOPWORDS`), so the index and the stats report agree on words.

- `extract-search-doc` (TL287) — normalises one envelope (event `BusEvent`, JSONL artifact line,
  plain string) into `{ id, title, text, mtime, lang?, source }`. Text comes from
  `text|body|content|markdown|summary`; blank/binary items are marked `skipped` and logged with one
  WARN line instead of failing the run.
- `build-search-index` (TL288) — accumulates documents in a run-keyed state (no close hook, so the
  map is LRU-bounded to 16 runs), tokenizes them, and atomically rewrites
  `<project>/.mt/index/search.json` on every invocation; the last batch leaves the complete,
  deterministic v1 index (`version`, `builtAt`, `projectRootHash`, `documents`, `terms`, `trigrams`,
  `meta`). Caps: `maxDocChars` (16 KiB), `maxDocuments` (50 000), `maxIndexBytes` (50 MB, oldest
  documents drop in 10 % batches and are counted in `meta.dropped`); `storeText: false` keeps terms
  only. The document also lands in the `searchIndex` variable.

There is no `json://` target: the tool writes `outFile` itself (default
`.mt/index/search.json`, absolute or project-relative), the same way `statFreq`/`write-stats`
persist their output. `GET /api/search` reads the file; `POST /api/search/rebuild` runs the
pipeline. Sample: `samples/sample1-tutorial` pipe15 (`pipelines/pipe15-search-index.ts`).

## Translation eval harness (`tests/eval/`)

Offline regression harness under `tests/eval/`: fixtures (5 chapters + glossary), recordings (canned title/paragraph replies), `score.ts` (pure metrics via existing `lintLineParity` / `checkTermConsistency` / `checkTranslatedShare`, plus length ratio and recording parse-failure rate), `merge-variants.ts` (degraded recordings built from a committed one), `baseline.json` (recorded values + per-metric tolerances), and `eval.test.ts`. Run `pnpm --filter=@mt/tools run eval`; it prints the metric table and exits non-zero when any metric leaves its tolerance. A degraded recording (dropped line, blank slot, or untranslated paragraph) fails with the offending metric named.

Chapters 1-3 are short (3-4 paragraph lines); chapters 4-5 carry the production shape (16 and 11 body lines, one line over 400 chars, matching `books/book2`) and a shape-guard test keeps them there, because relative metrics dilute with chapter length: one merged line costs a 4-slot fixture 25% of its slots and a 16-slot one 6%, and `lengthRatioLines` stops seeing a single merge from 20 body lines on. A merged line that also re-wraps a long paragraph into two output lines is reported by `parityErrors` alone; a merge that keeps the slot count passes every structural metric and is visible only to the glossary term check (the gate is asserted both ways). The opt-in live mode (`pnpm --filter=@mt/tools run eval:live`, the `--live` path) runs the three short chapters — one request per body line at the GPU server's latency would overrun its timeout — through `createChapterBodyTranslator` against `MT_OLLAMA_URL`, reports metrics without gating, and is not part of `pnpm test:gpu`.

## Book-stage tools (moved from sample2)

The former `@mt/bookkit` package is folded into this package: its tool implementations and pure
helpers live in `normalization/`, `verification/` and `modification/`, and the sample-specific
path/branch/LLM policy lives in `samples/sample2-practical/lib/`. No separate package remains.

| TL ID | Exports | Tool name | UCs | Module |
|---|---|---|---|---|
| TL261 | `createGlossaryIndexTool`, `writeGlossaryIndexTool` | `write-glossary-index` | UC084 | `normalization/glossary-index.ts` |
| TL262 | `collectChapterStats` | `collect-chapter-stats` | — | `normalization/chapter-stats.ts` |
| TL263 | `writeStats` | `write-stats` | UC056 | `normalization/chapter-stats.ts` |
| TL264 | `createSplitChapterTool` | `split-chapter` | UC056 | `normalization/chapter-split.ts` |
| TL265 | `writeSplitOutputs` | `write-split-outputs` | UC056 | `normalization/chapter-split.ts` |
| TL266 | `createCollectChapterQuality`, `collectChapterQuality` | `collect-chapter-quality` | UC057 | `verification/chapter-quality.ts` |
| TL267 | `createWriteQualityTool`, `writeQuality` | `write-quality` | UC057 | `verification/chapter-quality.ts` |
| TL268 | `writeSummaries` | `write-summaries` | — | `modification/book-outputs.ts` |
| TL269 | `writeGlossary` | `write-glossary` | — | `modification/book-outputs.ts` |
| TL270 | `writeTitles` | `write-titles` | UC059 | `modification/book-outputs.ts` |
| TL271 | `tagWithGlossary` | `tag-with-glossary` | UC060 | `modification/book-outputs.ts` |
| TL272 | `sortChapters` | `sort-chapters` | — | `modification/book-outputs.ts` |
| TL274 | `writeEntities` | `write-entities` | — | `normalization/entity-projection.ts` |
| TL275 | `writeVocabulary` | `write-vocabulary` | — | `normalization/vocabulary-report.ts` |
| TL276 | `createPreprocessChapterTool` | `preprocess-chapter` | UC058 | `modification/preprocess.ts` |
| TL277 | `createEmitCleanChapter` | `emit-clean-chapter` | UC058 | `modification/preprocess.ts` |
| TL278 | `createWritePreprocessReport` | `write-preprocess-report` | UC058 | `modification/preprocess.ts` |
| TL279 | `createBatchTitleTranslator` | `batch-title-translator` | UC059 | `modification/batch-title-translator.ts` |
| TL283 | `createChapterPartSplitter` | `chapter-part-splitter` | UC056 | `normalization/chapter-split.ts` |
| TL284 | `createPasteChapterTitle` | `paste-chapter-title` | — | `modification/paste-chapter-title.ts` |
| TL285 | `titlesToPasteInputs` | `titles-to-paste-inputs` | UC059 | `modification/translate-title-inputs.ts` |
| TL286 | `createRuTitleFromChapterDoc` | `ru-title-from-chapter-doc` | UC060 | `modification/ru-title-from-chapter-doc.ts` |
| TL289 | `writeChapterQualityFrontmatter` | `write-chapter-quality-frontmatter` | UC057 | `verification/chapter-quality-frontmatter.ts` |
| TL290 | `applyPreprocessRow` | `apply-preprocess-row` | UC058 | `modification/preprocess.ts` |
| TL291 | `createSummaryWriter`, `summaryWriter` | `summary-writer` | — | `modification/book-outputs.ts` |
| TL292 | `writeChapterQualitySignals` | `write-chapter-quality-signals` | UC057 | `verification/chapter-quality.ts` |

### `createBatchTitleTranslator` titles reuse

`createBatchTitleTranslator({ chaptersDir, ... })` reuses the RU titles an earlier stage already
produced. At invoke it reads `<chaptersDir>/titles.json` (`{ "<n>": { en, ru } }`) and matches on the
trimmed EN heading (the bare title, without the `#` marker); a match is used as-is, the rest go into the single
`xml` request, so a batch whose titles are all present makes no LLM call. Matching preserves the input
order. When at least one title was reused, the tool logs one INFO line:
`[titles] reused <n>/<m> from titles.json`.

A missing file keeps the translate-everything behaviour; an unreadable or malformed one logs one
`[titles]` warn and translates everything (never fatal). `reuseTitles: false` opts out;
`titlesFile` overrides the file name. Titles written by the `translate-titles` stage (`writeTitles`)
are therefore the source of truth for RU titles.

The single batch request's output budget resolves `maxTokens` option >
env `MT_TRANSLATE_TITLE_MAX_TOKENS` > `settings.translate.title.maxTokens` > default `4096`
(`DEFAULT_TITLE_MAX_TOKENS`). A settings value must be a positive integer (or numeric string), otherwise
the invoke throws naming the key; an invalid env value falls back to the default silently. The resolver
runs only when there is something to translate, so a fully reused batch never fails on a bad setting.

A thinking model can spend the whole budget on reasoning and answer with empty content and
`finishReason: stop`; the tool then throws a retryable `LlmError` before parsing, naming the resolved
budget and both knobs, so the engine retry applies instead of a misleading `returned 0 line(s)`. Raising
`translate.title.maxTokens` / `MT_TRANSLATE_TITLE_MAX_TOKENS` or lowering `llm.reasoningEffort` fixes it.
A reply cut off at the budget keeps its own retryable `finishReason: length` error.

### Shared stats-path resolution

`resolveStatsPath(options, ctx, owner?)` in `normalization/stats-path.ts` (internal, not
barrel-exported) resolves the stats artefact lazily at the first invoke, in this precedence order.
`readStats(path, owner = 'split')` lives in the same module; `chapter-split.ts` re-exports it for
existing callers.

1. `statsPath?: string | (() => string)` — explicit escape hatch, used verbatim.
2. `statsUri?: string` (default `@schema`) + `statsFile?: string` (default `stats.json`) — the URI is
   expanded through mt.json `uris` (and code-registered aliases), the path is anchored at
   `ctx.run.global.project.root`, and `statsFile` is appended unless the path already ends with it
   or with `.json`.
3. Default `@schema` + `stats.json`.

Pipelines therefore call `createSplitChapterTool()` with no arguments when the project declares
`"uris": { "schema": "md://./chapters/schema" }`; a missing alias throws an actionable error naming
the URI and the `statsUri` / `statsPath` overrides.

`createCollectChapterQuality({ ratioToMean })` uses the same resolver. `ratioToMean` accepts either
a `(bodyChars: number) => number` callback or a source object `{ statsUri: string; statsFile?: string }`.
The object form resolves at the first invoke, reads `book.mean`, caches it per run context, and
records `mean > 0 ? bodyChars / mean : 0`. `ratioToMean: { statsUri: '@schema' }` therefore reads the
project's `schema` alias without sample-local path code.

`createCollectChapterQuality({ names })` accepts a `() => ReadonlySet<string>` thunk or a
chapter-directory source `{ chaptersUri?: string; chaptersDir?: string }`. The object form resolves
`properNounSourcesOf(dir)` (`glossary.json`, `names.json`, `schema/entities.json`) and caches the
corpus per project context; `chaptersDir` wins over the URI alias. `createWriteQualityTool({ source })`
accepts a string or a thunk: a string expands through the project's URI aliases at invoke time, a
thunk is called unchanged.

Pure helpers (`buildStats`, `planSplit`, `buildQuality`, `buildGlossaryIndex`,
`renderPriorTerms`, `buildVocabularyReport`, `projectEntities`) are exported for tests and
custom pipelines. `withBookTitle`/TL273 was removed: `bookCompiler` takes `{ title, chapters }`
directly.

### Gate-aware preprocess tools

`createPreprocessChapterTool({ gate?, llm?, glossary?, glossaryUri? })` and
`createWritePreprocessReport(gate = 'preprocess')` take a **gate name**, not a plan callback.
Both call `readGatePlan(gate, env, ctx)` from `@mt/core` at invoke time: the artifact comes from
exchange variable/meta overrides, then env `MT_GATE_<NAME>_ARTIFACT`, then settings
`gates.<name>.artifact` (mt.json); `force` follows the same chain (`MT_GATE_<NAME>_FORCE`,
`gates.<name>.force`, `gates.<name>.forceEnv`/`forceValue`). The chapter tool keeps
`gateNeedsWork(plan, n)` so a passing chapter is copied byte-identically with no LLM resolved;
the report tool reads the plan once per invoke and writes the unchanged
`{ version, verdict, forced, chapters }` shape. A missing artifact *file* means verdict
`missing` (skip unless forced); missing *config* throws the core resolution-chain error.
`glossaryUri` resolves a chapter directory (`chaptersDir`/`chaptersUri` rules) and reads its
`glossary.json` lazily, only after the gate needs work; `glossary` wins when both are set. A missing
or malformed file means no gender pins.

### Title and chapter-URI glue

- `titlesToPasteInputs` (`modification/translate-title-inputs.ts`, TL285) maps the translated
  title batch plus the `chapters` variable onto `{ chapterNum, titleRu }` items.
- `createRuTitleFromChapterDoc({ chaptersDir?, chaptersUri? })`
  (`modification/ru-title-from-chapter-doc.ts`, TL286) reads the RU title of an existing
  `ru/chapter<N>.md` (frontmatter `title`, else H1) into `meta.titleRu`, so a rerun keeps the
  pasted title; absent file = pass-through.
- Chapter tools (`createChapterBodyTranslator`, `createBatchTitleTranslator`,
  `createPasteChapterTitle`, `createTranslateOutputs`, `createGlossaryIndexTool`) accept
  `chaptersDir` (explicit path, wins) or `chaptersUri` (alias expanded through mt.json `uris`,
  default `@chapters`); `tagWithGlossary` takes a directory string or
  `{ chaptersDir?, chaptersUri? }`. They resolve the directory at invoke time via
  `resolveChaptersDir` (`core/chapters-uri.ts`).

## Sample-stage tools (moved from the old samples, T129)

Reusable glue so sample pipelines only compose package tools (no bespoke `defineTool`).

- `core/llm-picker.ts` — `pickLlmTool({ env, mockSource, configPath })` / `readLlmConfig` / `LLM_TOOLS`: single LLM
  config point (`MT_LLM_TOOL`, `MT_LLM_MODEL`, `MT_LLM_USE`, mt.json `settings.llm.*`; default offline `mock`).
  Returns `{ tool, model, gate, schemaCall, translate }`. Pass `configPath` = the project's `mt.json`
  (default `./mt.json` of the cwd); its `imports` (e.g. a gitignored `mt.local.json`) are merged in first.
  Used by both samples. `mockLlmChoice(source, model)` is the offline mock backend as
  an `LlmChoice` (building block of `mockLlm`).
- `core/llm-install.ts` — process-level mock install (`defineProcess().install(mockLlm({ source }))`):
  a module registry holding the installed `LlmChoice` provider. LLM-backed factories
  (`createSummaryTool` family via `runPromptWithRetry`, `createTitleTranslator` /
  `createParagraphTranslator` via the default `translate` slot, plus `createGlossaryExtractor`,
  `createBatchTitleTranslator`, `createPreprocessChapterTool` and the translation-stage
  translators) call `resolveProcessLlm()` **at invoke time** when no explicit
  `call`/`translate` was passed: explicit arg > `MT_LLM_TOOL` / mt.json naming a
  real backend (lazy `pickLlmTool()`) > installed mock (pick = `mock`, the default) > factory default.
  Helpers: `installLlmProvider` / `uninstallLlmProvider` / `getInstalledLlmProvider` / `resetProcessLlm`
  (tests). Full write-up incl. the planned router-backed stub mode: [../guiding/mock-tools.md](../../guiding/mock-tools.md).
- `normalization/chapter-record.ts` — `toChapterRecord`, `chapterRecordMapper` (raw `{key,value}` -> `"title\nbody"`,
  `meta.chapterNum`), `lineTextToMarkdown` (first line -> `# title`, other lines -> paragraphs, `{ text }`),
  `unwrapMarkdownText` (`{ text }` -> string, undoes remark `\[` escaping).
- `normalization/llm-typo-fix.ts` — `createLlmTypoFix({ call, enabled })`: rejects replies that change the line count.
- `normalization/llm-summary.ts` — `createLlmSummaryWithFallback({ call, enabled })`: LLM summary, heuristic summary
  (`heuristicSummaryByItem` variable) when the loop guard fell back. `enabled: false` = pass-through.
- `normalization/glossary-extractor.ts` — `readGlossaryFile(path)` (for `createGlossaryExtractor({ load })`).
- `modification/analyze-outputs.ts` — `analyzeOutputs` / `createAnalyzeOutputs({ summaryDir, taggedDir, glossaryFile })`:
  `mdOutputs` variable for `schema/chapter<N>.summary.md`, `en-tagged/chapter<N>.md`, `glossary.json`.
- `normalization/translation-stage.ts` — `onlyChapters()` (`MT_ONLY_CHAPTERS`), `translateConcurrency()`
  (`MT_TRANSLATE_CONCURRENCY`), `translateBlockLines()` / `translateBlockLinesWarning()`
  (`MT_TRANSLATE_BLOCK_LINES`, helper default 6; above `TRANSLATE_BLOCK_LINES_SAFE_MAX` = 8 the body tool logs
  one `warn`), `resolveTranslateBodyConfig(ctx, options)` + `TranslateBodyOptions` / `TranslateBodyConfig` and
  `TRANSLATE_MAX_TOKENS_{LINE,BLOCK,CAP}`, `chaptersToTitleInputs`,
  `createGlossaryTitleTranslator({ call, chaptersDir, mode })` (slot for `createTitleTranslator`),
  `createChapterBodyTranslator({ call, chaptersDir, mode, blockLines, concurrency, maxTokens, terms, priorTerms })`
  (per-line or block translate with glossary + summary injection and retry memo; every knob resolves through
  `resolveTranslateBodyConfig`, `blockLines` default 1 = one call per line; `priorTerms: true` = lazy glossary
  index; `mode` selects the `TranslateWorkMode`, default `'plain'` = unchanged behaviour),
  `translateTaggedChapter` (collects every reply's `<terms>` report of the chapter into `onTerms`), `titleOf`.
  A block whose reply does not mirror the source line count or fails the per-line parity check falls back to per-line requests (logged as a `warn`); every passed line is memoised.
  Non-plain replies are parsed with `parseTranslationReply` (retryable parse
  error on missing/duplicate ids/keys); the line-parity check compares against the source line. `chaptersDir` holds
  `glossary.json` and `schema/chapter<N>.summary.md`. `scored: true` (or `MT_SCORED=1`) turns on the
  block-path fan-out from `scored-stage.ts`; `scoredCandidates` overrides the backends.
- `normalization/scored-stage.ts` — `createScoredLlmStage({ stage, candidates, buildCall })` (`MT_SCORED=1`):
  sends one block prompt to up to `MT_SCORED_MAX_CANDIDATES` (default 2, cap 3) candidate backends in
  parallel (`Promise.allSettled`), scores each reply (`scoreCandidateReply`: line-parity hard gates plus
  soft penalties) and returns the winner. Each reply is cached under a candidate-specific key, and one
  `metrics_events` row per candidate records latency/tokens/score. `MT_SCORED_MIN_GAP` (default 0.05)
  keeps the first candidate when the top two are that close; `MT_SCORED_TIMEOUT_MS` bounds one request.
  When every candidate fails, `ask()` returns `undefined` so the caller keeps the ordinary single-call path.
  The default `scoredCandidates` come from `readCandidates('translate', ...)` (see
  [llm-toolkit.md](llm-toolkit.md#scored-candidates-llm-candidatesstage)); the sample's `check-llm` probes every configured candidate.
- `verification/chapter-pairs-linter.ts` — `chapterPairsLinter`: `lineParityLinter` over each `{ en, ru }` pair, `parityByChapter` variable.
- `modification/translate-outputs.ts` — `createTranslateOutputs({ chaptersDir?, chaptersUri?, partSeparator? })`: `ru/chapter<N>.md` + merged `titles.json`. A pair carrying `terms` prepends a deduped `terms:` frontmatter block to its chapter file (read back by `readChapterDoc` as `chapter.terms`); without a report the file is byte-identical to before.
