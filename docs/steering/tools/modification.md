# Tools — stats, prompts, git, sample-stage tools

> Part of [the tools steering doc](../tools.md).

## Stats, prompts, git, sample-stage tools

### `heuristic-summary.ts` / `glossary-extractor.ts` / `term-tagger.ts`

Analysis tools, all accept a single `itemOf(env)` or a batched `env.items` corpus. The glossary extractor is
offline by default and uses an LLM backend when one is given.

- `heuristicSummaryTool` / `createHeuristicSummaryTool({ sentences })` — extractive summary (lead sentence +
  highest term-frequency sentences, original order). Same variable contract as `summaryTool`: `summary`,
  `summaryByItem`, plus `heuristicSummaryByItem` (fallback for an LLM step).
- `glossaryExtractor` / `createGlossaryExtractor({ load, minCount, ignored, call, model, temperature, maxTokens,
  maxAttempts, nerBackend, relations, enrich, coOccurrence })` (T136) — candidates = capitalised multiword names,
  `[Bracketed]` short terms, repeated capitalised singles, **plus the NER candidates** (proper names and locative
  phrases, seeded by `createHeuristicNerBackend()` or a pluggable backend); type guess
  (`character|place|item|skill|term`, refined by the NER kind), `count`, `firstChapter`.
  `buildGlossary(chapters, existing)` merges into an existing glossary: existing entries keep `id/type/ru/aliases`
  and manual edits (human-added terms too), only `count/firstChapter` are recounted; the `ignored` / `rejected`
  lists are kept and `ignored` terms are never re-added. With an LLM backend (`call`, e.g.
  `pickLlmTool().schemaCall`) the corpus is analysed with the bundled
  `glossary.system` / `glossary.user` prompts: the terms of the previous glossary are **reused** (their `ru` and
  `type` win), only the new candidates are extracted, and a failed reply falls back to the heuristic glossary. Zero-argument defaults resolve at invoke time through `GLOSSARY_CHUNK_MODE`, `GLOSSARY_MIN_COUNT`, `GLOSSARY_RELATIONS_ENABLED`, `GLOSSARY_ENRICH_ENABLED` and `GLOSSARY_COOCCURRENCE`; explicit factory options still win.
  Result in `glossary` variable / `glossaryJson` variable / `glossaryGraph` variable / `glossaryGraphJson` variable / `chapterNums` variable.
  Shape: `{ terms: [{ id, term, type, count, firstChapter, ru, aliases, pending?, references?, description? }],
  ignored?, rejected? }`.
- `mergeExtractedEntries(glossary, entries, protectedIds)` — merges the entries reported by the model: a known term
  keeps its `ru` (and its `type` when it is protected, i.e. reused from the previous glossary — locked terms are
  always protected, T140: their `ru`/`type` are final), an unknown term is appended with the reported
  type/description. Pure.
- `applyRelations(glossary, relations)` / `coOccurrenceRelations(chapters, glossary)` — relation graph of the terms:
  `term.references` holds the names of the related terms (the ones that share a sentence of the corpus, plus the
  ones the model reported). `buildGlossaryGraph(glossary)` turns them into nodes/edges, `findReferences(graph, term,
  hops)` looks the related terms up within 1..3 hops. Pure.
- `mergeReportedTerms(existing, reported)` (T139) — conservative auto-merge of model-reported terms
  (`parseReportedTerms` output): new terms are auto-added (reported `type`/`ru`, unique slug id, `count: 0`),
  never renames an existing entry — a differing `ru` is queued in `term.pending` (skipped for locked terms,
  T140: a locked term is never re-proposed); values in `rejected` are never applied or re-queued; `ignored`
  terms are never added. Pure (no input mutation).
- `termTagger` / `tagTerms(text, glossary)` — wraps occurrences as `<term id="ID">text</term>` (longest match
  first, no nesting, fenced/inline code and `#` headings skipped, idempotent, line count preserved). Result in
  `taggedItems` variable (item untouched). `stripTerms(tagged)` restores the original text exactly.
- `term-timeline.ts` (T141) — per-chapter term state for re-translation: `GlossaryTerm.ruTimeline` /
  `genderTimeline` hold `{chapter, value}` overrides effective from `chapter` onward (gender flips MUST carry
  verbatim `GenderEvidence`). `resolveTermAtChapter` / `resolveGlossaryAtChapter` / `genderFlipsAt` apply the
  timelines (terms with `firstChapter` after the chapter are "not yet introduced"), `validateTimeline` reports
  unsorted timelines / missing-or-empty evidence, `verifyEvidenceQuotes` checks each quote occurs verbatim in
  its chapter source. `buildTranslationPrompt({ chapter })` resolves the glossary at that chapter and announces
  active gender flips with their evidence quote; `translateTaggedChapter` passes the chapter through.
- `glossary-llm.ts` — the LLM stages of the extractor: `extractGlossaryWithLlm` (the `glossary.system` /
  `glossary.user` prompts), `relateTermWithLlm` (the `glossary-relations.*` prompts), `enrichTermWithLlm` (the
  `glossary-enrich.*` prompts); `mapCategory` maps a model category to a glossary type, `parseGlossaryEntries` /
  `parseNameRelations` parse the answers. The prompt texts are bundled md files (`packages/tools/prompts/glossary*.md`,
  ported from the machinum-llm `.ST` templates), loaded through `loadBundledPrompt`.

### `stat-freq.ts`

Offline (no LLM) statistical frequency analyzer (T147). Accepts `itemOf(env)` (string) or a batched
`env.items` corpus; the envelope (and its cardinality) is returned untouched.

- `statFreq` / `defineStatFreq(options)` / `createStatFreq(options)` — options `{ stopwords?, minWordLen?,
  maxNgram?, topK?, outFile? }`: `stopwords` extends the built-in EN+RU list, `minWordLen` (default 1) drops
  shorter tokens, `maxNgram` (default 3) caps the n-gram size, `topK` (default 500) caps every ranked list,
  `outFile` additionally writes the report as JSON (atomic write, parent dir created). Zero-argument defaults for `minWordLen`, `maxNgram` and `topK` resolve at invoke time through `STAT_FREQ_MIN_WORD_LENGTH`, `STAT_FREQ_MAX_NGRAM` and `STAT_FREQ_TOP_K`; explicit options still win.
- Result in `statFreq` variable = `StatFreqReport`: `{ totalWords, uniqueWords, words: [{ word, count, share }],
  sentences: [{ sentence, count }], ngrams: [{ ngram, count }], top: [{ term, count, kind: 'word'|'ngram' }] }`.
  `totalWords` / `uniqueWords` count every token (stopwords included); `words` lists non-stopword tokens only,
  `sentences` only sentences occurring at least twice, `ngrams` only candidates without a stopword inside.
  Ranking: count desc, then term asc (code point, locale independent) — deterministic for the same input.
- Pure helpers: `buildStatFreqReport(texts, options)`, `splitStatSentences(text)`, `tokenizeWords(text)`.

### `stat-dict.ts`

Ranked translation dictionary built from a frequency report (T148). Offline, no LLM. The envelope (and its
cardinality) is returned untouched.

- `statDict` / `defineStatDict(options)` / `createStatDict(options)` — options `{ minCount?, topK?,
  glossaryFile?, reportFile?, outFile? }`: `minCount` (default 3) is the frequency threshold, `topK` (default 100)
  caps the new candidates, `glossaryFile` is the existing glossary to merge into, `reportFile` reads the
  `StatFreqReport` JSON from disk (overrides `statFreq` variable), `outFile` writes the merged glossary as JSON
  (atomic write, parent dir created).
- Report source: `reportFile` → `statFreq` variable → the envelope text (counted inline).
- Candidates: every term of `top`, `words` and `ngrams` (once, highest count wins) with `count >= minCount`,
  ranked count desc then term asc. Type = `guessType` on the capitalised term (n-grams default to `term`).
- Merge is conservative: existing entries are copied verbatim (id, term, type, count, `ru`, aliases, pending) and
  keep their order; new candidates are appended with an empty translation (`ru: null`) and a guessed type. A
  candidate matching an existing term or alias (case-insensitive) is skipped, `ignored` terms are never re-added.
  A missing glossary file means an empty glossary; a broken one is an error (translations are never dropped).
- Result in `statDict` variable = `Glossary` and `statDictJson` variable = its serialized form.
- Pure helpers: `buildStatDict(report, existing, options)`, `selectStatDictCandidates(report, options)`,
  `isStatFreqReport(value)`.

### `translation-prompt.ts` / `line-parity-linter.ts`

Building blocks of the `sample2-practical` / `pipe08` translate stage (EN->RU, line by line).

- `buildTranslationPrompt({ text, glossary, summary, extraRules, mode })` — `{ systemPrompt, userPrompt, usedTerms,
  untranslatedTerms, lockedTerms }`. `mode` is the `TranslateWorkMode` (`'plain' | 'xml' | 'properties'`,
  default `'plain'` = previous behaviour; deprecated alias of the global `PromptWorkMode`). The system prompt is
  composed by `composePromptBlocks('translate', mode, vars)` from the bundled `translate.system`, the global
  `llm.format.<mode>` and the `translate.output.<mode>` templates (registered prompt-registry defaults;
  `{{sourceLang}}`, `{{targetLang}}`, `{{text}}`, `{{glossaryBlock}}`, `{{summaryBlock}}`, `{{extraRules}}`,
  `{{mode}}` vars), with the previous hand-built composition kept only as a fallback when a template is missing.
  Injects ONLY glossary entries whose `<term id>` occurs in `text` (`term = ru`); terms with `ru: null` get a
  "transliterate consistently" block; **locked terms are always injected even when their id does not occur in the
  text** (returned separately in `lockedTerms`), so fixed translations are rendered exactly as the human decided.
  The chapter summary is added as context only. The system prompt ends with a rule asking for a trailing
  `<terms>[...]</terms>` JSON block reporting source terms NOT in the glossary. `userPrompt` is the text with
  `<term>` tags stripped, wrapped per mode: `plain` is the bare text (no wrapper — the reply must be the
  translation line-by-line); `xml` wraps each line as
  `<result><id>N</id><origin>…</origin></result>`, `properties` as `N=text`, both inside a `<context>` block. `cleanTranslation(reply)` drops
  `<think>` blocks, `<terms>` report blocks and `<term>` tags — it deletes the report, so read it first:
  `parseReportedTerms(reply)` (zod-validated, never throws) parses it into core's `ReportedTerm[]` (invalid entries
  dropped, deduped case-insensitively); `parseReply(reply, mode)` (in `translation-reply.ts`) is the seam that
  returns both `{ clean, terms }`; `termIdsIn(text)` lists tag ids. `parseTranslationReply(reply, mode)` parses a reply
  per mode: `xml`/`properties` extract and sort by numeric
  id/key, requiring contiguous 1..N — missing/duplicate ids/keys throw a retryable `TranslationReplyParseError`
  (a thin wrapper over the shared `StructuredReplyParseError` from `core/prompt-blocks.ts`; same retry contract
  as `LineParityError`).
- Prompt context slots (roadmap step 8): `buildTranslationPrompt({ entities, vocabulary })` takes pre-rendered EN
  text and injects it as `{{entityBlock}}` / `{{vocabBlock}}` in `translate.system` — glossary, entities, recurring
  terms, the `<terms>` report rule, then the summary; empty/absent text renders an empty block. `translation-stage.ts`
  fills them from `schema/chapter<N>.entities.json` (`Named entities in this chapter (keep spelling and gender
  consistent):` + `- Name (kind; aliases: a, b)` lines, cap 1500 chars) and `schema/vocabulary.json`
  (`Recurring terms (translate the same way every time):` + `term (kind, ×count)` lines for the terms whose
  `chapters[]` contains N, cap 800 chars). `MT_TRANSLATE_SLOTS` (comma list of `summary|glossary|ner|vocab`, an
  unknown value throws) selects a subset; a missing slot file renders `''` with one `[WARN]`, while
  `MT_TRANSLATE_SLOTS_STRICT=1` turns that warn into a throw. `createChapterBodyTranslator({ slots })` defaults to
  all four.
- Context-slot descriptors + translate budget (docs/plans/translation-slots-chunks.md):
  `translation-stage/context-slots.ts` describes every slot as a `TranslateContextSlotSpec`
  `{ name, loader, priority, maxTokens }` (`DEFAULT_CONTEXT_SLOTS` covers the five `TranslateSlot` names in
  `TRANSLATE_SLOTS` order). `resolveContextSlots({ specs, selected, chaptersDir, chapter, ctx, budgetTokens })`
  renders the selected slots, caps every block at its own `maxTokens` (`capTextTokens`), skips absent artefacts
  silently and shrinks the rest into `budgetTokens` (`shrinkContextSlots`: ascending `priority` first, a block at
  its cap is dropped). The `glossary` loader renders `term = ru` accounting lines (not the raw artefact JSON — the
  prompt builder injects the parsed glossary itself). `createChapterBodyTranslator({ contextSlots })` overrides the
  descriptors; the resolved blocks are LRU-cached per chapter (parts of one chapter share one load) and logged once
  per chapter: `[translate] chapter=N slots=summary,glossary`.
  The budget comes from `resolveTranslateBudget(ctx, options)` (`translation-stage/config.ts`, exported with the
  `TranslateBudget` type): per field **tool option > mt.json `settings.translate.budget.*` > env
  `MT_TRANSLATE_BUDGET_*` > default**; an invalid settings value throws naming `settings.translate.budget.<key>`.
  Keys (chars, the pipeline-facing unit; RU ≈ 3.5 chars/token via `TRANSLATE_CHARS_PER_TOKEN`): `maxChars` (model
  context in RU chars, default 12000), `thinkReserve` (default `estimateReasoningReserve(model)` in chars),
  `slotsReserve` (default 25% of `maxChars`), `outputReserve` (default `maxChars / 2`). Derived:
  `chunkChars = maxChars − thinkReserve − slotsReserve − outputReserve − overheadChars`, `slotsCeiling =
  min(slotsReserve, chunkChars / 4)` (slots never starve the body; `resolveSlotsTokenBudget` converts it to
  tokens), `partChars = chunkChars`.
- Chunk flow tools: `createChapterPartSplitter({ partChars? })` (`normalization/chapter-split.ts`) is a
  **fixator**: one chapter in, one out with body chunks joined by `---` (`joinChunks`). Frontmatter is
  preserved verbatim and its fences never count as separators; existing separators are reused
  (`parseChunks`), otherwise `splitChapterToParts(body, partChars)` runs (`partChars` from
  `resolveTranslateBudget`). H1 stays on chunk 0; meta gets `chunkCount`; log
  `[chunk] chapter=N parts=K reused=…`; a second run is byte-identical.
  `createPasteChapterTitle({ chaptersDir?, chaptersUri? })` pastes `{ chapterNum, titleRu }` into
  `chapters/ru/chapter<N>.md` (frontmatter `title:` when present, else the H1) byte-surgically; no-op when
  the ru file is absent. `createTranslateOutputs` joins parts with `partSeparator` (default `''`; the
  `---` flow passes `'\n\n'` because `parseChunks` trims). Chapter tools accept `chaptersDir` or
  `chaptersUri` (default `@chapters`) and resolve at invoke time via `resolveChaptersDir`.
- Block translation (roadmap step 9): `createChapterBodyTranslator({ blockLines, maxTokens })` sends `blockLines`
  consecutive body lines per `xml` request (reply `<result><id>N</id><translated>…</translated></result>`);
  default `blockLines: 1` keeps the historical per-line path. A block is trusted only when its ids are exactly `1..blockLines`: a merged
  source line renumbers the rest, so a short set ships a chapter that is shifted yet count-parity-clean (T315). A truncated or empty reply
  (`LlmError`), an unknown failure or a partial reply gets one whole-block retry. An id-set rejection does not: the retry repeats the same
  structural failure, so the reply keeps no line and its window, like any line still missing or failing the single-line parity check, gets
  one per-line request (`fallbackLines` in the stats line). Every retry decision logs one `[translate] chapter=N retry=<reason>` line
  (`retry:llm-error`, `retry:partial`, `retry:unknown`, `skip:block-id-set`), and the stats line ends with `retries=N` (whole-block retries
  sent). Passed replies are memoised under the per-line prompt key, so resumed runs re-send nothing. A reply with `finishReason: 'length'`
  throws a retryable `LlmError`.
  The factory resolves its knobs itself (`resolveTranslateBodyConfig`, exported): per field, first defined
  wins — **tool option > env > mt.json > default**. Env layer: `MT_TRANSLATE_BLOCK_LINES`,
  `MT_TRANSLATE_CONCURRENCY`, `MT_TRANSLATE_MAX_TOKENS`, `MT_TRANSLATE_TERMS` (an absent variable falls
  through; an invalid one keeps the historical silent fallback of `translateBlockLines()` /
  `translateConcurrency()`). mt.json layer: flat keys `translate.body.blockLines`, `.concurrency`,
  `.maxTokens`, `.terms` (numbers may be numeric strings; an invalid value throws naming
  `settings.translate.body.<key>`). Defaults: `blockLines` 1, `concurrency` 1, `maxTokens` 2048 per line
  and 8192 in block mode, capped at `TRANSLATE_MAX_TOKENS_CAP` (8192). `terms` is mode-aware when no layer
  sets it: **off** in block mode, **on** per line (T263). One INFO line per tool instance:
  `[translate] block=6 conc=3 terms=off`.
  `priorTerms: true` reads `chaptersDir/glossary-index.json` lazily once per tool instance (gated by
  `MT_PRIOR_TERMS=0`); a function renders the block itself. The sample leaves the slot off: it added
  233 prompt tok/call, and the same-session A/B measured the chapters stage 21 % faster without it
  (T558). The sample sets `translate.body.blockLines: 6`, `translate.body.concurrency: 3` in `mt.json`.
- `lintLineParity(en, ru, opts)` (pure) / `lineParityLinter` / `createLineParityLinter({ throwOnError, minCyrillicRatio,
  cyrillicSeverity })` — `{ en, ru }` item in/out, `parity` variable = `{ ok, enLines, ruLines, errors, warnings,
  cyrillicRatio, issues[] }`. Hard errors: `line-count`, `empty-line-position`, `bracket-line-position`,
  `term-tag-left`, `think-block`, `low-cyrillic`; warn: `untranslated-line`. On a hard error the tool throws
  `LineParityError` (`retryable: true`) so the engine retry kicks in; after the last attempt the run fails with the
  message. `LineParityError.feedback` / `parityFeedback(report)` = measured feedback for retry-prompt injection
  (line counts + delta, Cyrillic ratio, hard-error messages; T138). Standalone check without `mt`: `samples/sample2-practical/lint-parity.ts [enDir] [ruDir]`
  (chapters paired by number, so the EN side may be the fixated chapters, the extracted ones or the book itself; table, exit 1 on mismatch).
- `lintPromptTemplate(name, text, { allowedVars })` (pure) / `lintPromptSet(family, templates, { modes, allowedVars,
  output })` (pure) / `lintTranslatePromptSet(templates)` (pure, thin wrapper for the `translate` family) — prompt
  template linter (issue objects, never throws): `placeholder-syntax` (unbalanced `{{`/`}}`, invalid names, triple
  braces), `single-brace-var` (ST-style `{text}` leftovers; ignored inside code fences), `unknown-var` (against
  `allowedVars`), `empty-template`. `lintPromptSet` guards a family's full prompt set used by
  `composePromptBlocks` (`<family>.system` renders with the builder var set; every mode has the global
  `llm.format.<mode>` block and an output block — `<family>.output.<mode>`, the single `<family>.output`, or an
  explicit `output` name). Exercised by `tests/prompt-linter.test.ts` against the real bundled translate /
  summary / proofread / `llm.format.*` sets (not called at runtime).

### `core/wait-for-file.ts`

- `waitForFile` / `createWaitForFile({ path, pollMs?, timeoutMs?, consume? })` — pipeline latch. Polls for the
  file at `path` (default `./latch/{item}.latch`) and resolves once it appears, then optionally unlinks it
  (`consume`, default `false`). `{item}` / `{id}` in the path are substituted from the exchange; relative
  paths resolve against the project root. `pollMs` defaults to 100, `timeoutMs` to 0 (no limit). A timeout
  throws a non-retryable error naming the path. `idempotent: true`, category `pipeline`. Sets the resolved
  path in the `latchFile` variable and passes the item through unchanged. Used by `samples/sample1-tutorial`'s
  `stop-resume` pipeline to gate each item, so the run can be paused and resumed deterministically.

### `modification/git-tools.ts`

- `gitStage` / `createGitStage({ pathspecs?, repoRoot? })` — stages changes with `git add`. Pathspecs come
  from options, then the envelope `meta.gitPaths` (string or `string[]`), then `git add -A`. Sets
  `gitStaged` (count of staged files) in the envelope meta. Item passes through unchanged. Category `git`.
- `gitReset` / `createGitReset({ mode?, ref?, pathspecs?, repoRoot? })` — runs `git reset <mode> <ref>`.
  `mode` is `soft` | `mixed` | `hard` (default `mixed`), `ref` defaults to `HEAD`, `pathspecs` limits the
  reset scope. Sets `gitReset` (the mode) in the envelope meta. Category `git`.
- `gitCommit` / `createGitCommit({ message?, stage?, pathspecs?, repoRoot? })` — stages (unless
  `stage: false`) and commits. Message resolves from options → `meta.commitMessage`/`meta.message` →
  generated `mt(<pipelineId>): <n> envelopes`. Sets `commit` (short hash) and `commitMessage` in the
  envelope meta; `commit: null` when there is nothing to commit (no-op, not an error). Category `git`.

All three resolve the repo root from options → `ctx.run.global.project.root` → `process.cwd()` and
throw when it is not inside a git repository. Items pass through unchanged; failures throw with the git
stderr.

### `modification/slot-tools.ts`

The pieces the generated [slot templates](../core/slots.md) use (`mt init` writes `slots/git.ts` and
`slots/metrics.ts` referencing them):

- `gitMessageCreator` / `createGitMessageCreator()` — tool `git-message-creator` (TL282), category `git`.
  Sets `meta.commitMessage` to `mt(<pipelineId>): <short item summary>` — deterministic, single line, at
  most 100 chars (`COMMIT_MESSAGE_MAX_LENGTH`) — and passes the envelope through unchanged otherwise.
  The in-place `git://` target reads it from the last written envelope, so the commit subject describes
  the run without an LLM.
- `commitTiming` — `around` interceptor: times the wrapped tool invoke and writes the elapsed whole
  milliseconds to `meta.commitTimingMs`. Transparent; a failed invoke propagates unchanged.
- `metricsAround` / `createMetricsAround({ channel? })` — `around` interceptor: times every tool invoke
  and publishes one `metrics` bus event (default channel `metrics`) with
  `{ runId, pipelineId, stepId, stepName, outcome, durationMs, count, totalDurationMs, errorMessage? }`.
  It only publishes — persistence stays with the engine `MetricsRecorder`, so no second store appears.
  Read it with an `events://metrics` source.

### Sample-stage tools (moved from the old samples, T129)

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
