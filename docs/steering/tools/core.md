# Tools — chapter and core tools

> Part of [the tools steering doc](../tools.md).

## Chapter and core tools

### `chapter-validator.ts`

- `chapterValidator` — structural markdown validation (heading hierarchy, code block languages, link integrity, repeated paragraphs)
- `forbiddenCharDetector` — finds zero-width chars, forbidden control chars
- `typoFinder` — detects common Chinese/English typos, mixed scripts

Each multi-check tool runs its checks as a named stage chain (`stage-chain.ts` → `runToolStages`), so
every check has its own metric row and a failing check names itself in `StageError`:
`chapter-validator` = `frontmatter` → `h1` → `headings` → `code-blocks` → `links` → `duplicates` → `report`
(checks in `chapter-structure.ts`); `typo-finder` = `spell-check` → `suggestions` → `merge-warnings` →
`report`; `markdown-formatter` = `bullets` → `tabs` → `fences` → `render` → `report`.
`forbidden-char-detector` is single-phase and stays unwrapped. Same convention in
`line-parity-linter` (`lint` → `escape-hatch` → `report`), `chapter-doc-linter` (`load-en` → `load-ru` →
`lint` → `report`), `chapter-pairs-linter` (`pairs` → `lint` → `report`), `stat-proofread`
(`terms` → `shares` → `report`), `languagetool-check` (`chunk` → `check` → `assemble` → `write` →
`report`) and `chapter-quality` (`body` → `typos` → `forbidden` → `structure` → `leaks` → `foreign` →
`quotes` → `tokens` → `report`, signals split into `chapter-signals.ts`). Pattern + rules:
[tools/patterns.md](patterns.md).

### `chapter-doc.ts`

Reads/writes chapter YAML-frontmatter documents (`.chapter-doc.yml`). Internal format for passing per-chapter metadata between tools. Exports: `readChapterDoc`, `writeChapterDoc`, `toChapterBody`, `termsOfBody`, `chapterDoc` (composable tool: slots `build` + `emit` -> `chapters/en`), `ChapterDocNode`, `ChapterMetadata`.

`ChapterDoc` is frontmatter (`number`, `series?`, `warnings`, `terms`, `meta?`) plus one core domain entity: `chapter: Chapter` (`chapter.title` is the H1, `chapter.body` the markdown body, `chapter.terms` the reported `<terms>` table). `ChapterBodyInput = string | Chapter | ChapterNode | ChapterBody | LegacyChapterParagraph[]`; `toChapterBody()` is the single normalization point (raw markdown, legacy `{ lines[] }[]`, domain chapter or tree view -> body text) and `termsOfBody()` reads the report off the same shapes (markdown has none -> `[]`). `writeChapterDoc` emits frontmatter + `# chapter.title` + `chapter.body`; `readChapterDoc` parses frontmatter, extracts the H1 and rebuilds the body through the tree (so `---` stays a plain line), putting a `terms:` block back on the chapter.

#### Chapter metadata

`readChapterDoc` returns a `ChapterDocNode` (implements `ChapterDoc`) with `metadata(): ChapterMetadata`. Typed accessors mirror frontmatter `number` / `series` / `warnings`; `get` / `set` / `add` / `has` / `remove` / `keys` / `toObject` cover arbitrary keys. `add` throws when the key already exists (`set` overwrites; `undefined` removes). Unknown frontmatter keys live on `ChapterDoc.meta` and round-trip through `writeChapterDoc` (known keys — `number`, `series`, `warnings`, `terms` — first, then extras alphabetically); `terms` is known, so the report never appears on `meta`, only on `chapter.terms`. `chapterDocBuild` accepts optional `meta` and merges it into the `chapterDoc` variable; `meta.terms` overrides what the body carries.

#### Chapter body tree

`ChapterDocNode.chapterTree(opts?)` returns the mutable core `ChapterNode`; `ChapterDocNode.chapter` returns its plain `Chapter` snapshot. Mutations (`line.text`, `paragraph.setText`, `tree.title = ...`) are reflected in `doc.chapter` and in `writeChapterDoc` output. The doc has no chunk layer — the whole body is one chunk, so `---` lines stay plain lines; pass `DomainTreeOptions` (e.g. `tokenize`) to `chapterTree(opts)` to rebuild with extras.

`chapter-doc-linter` (`createChapterDocLinter`, TL253) parses `{ en, ru }` chapter documents and runs `lintLineParity` on their normalized content (frontmatter dropped, `# title` + body kept); report lands in the `parity` variable, hard errors throw a retryable `LineParityError` unless `throwOnError: false`.

### `book-compiler.ts`

Assembles chapters back into one book. Exports: `bookCompiler` (composable tool: slots `build` -> `validate` -> `emit`), `bookCompilerBuild`, `bookCompilerValidate`, `bookCompilerEmit`, `VAR_BOOK`.

- `build` — chapter inputs (`ChapterDoc`, chapter markdown, domain `Chapter`, or a list of them) -> `BookDoc` (`{ title, chapters, toc, warnings }`); publishes the `book` variable.
- `validate` — deterministic completeness report (no LLM): `GAP`, `DUPLICATE_NUMBER`, `OUT_OF_ORDER`, `EMPTY_BODY`, `DUPLICATE_TITLE`, `DUPLICATE_PARAGRAPH` (cross-chapter near-duplicates, 64-bit FNV-1a over normalized text). Findings are `{ code, chapterNumber?, message }`, mirroring the `chapter-doc` warning shape.
- `emit` — pure: renders one markdown book (YAML frontmatter `title`/`chapterCount`/`wordCount`, TOC with anchor links, `---` separators, one `#` heading per chapter, trailing newline). The `book://` waypoint target (`WT016`) does the writing.

### `schema-doc.ts` + `schema/`

LLM-powered schema document generation. The mdshape document format (`SchemaDocEnvelope`, `readDoc`,
`writeDoc`, `schemaDocWriter`) lives in `schema-doc.ts` and stays pure; the five extraction tools live in
`packages/tools/src/schema/`, one file each:

- `summary.ts` — `summaryTool` / `createSummaryTool` → `summary` variable; `notesSummaryTool` / `createNotesSummaryTool({ count })` → `summaryNotes` variable + `summary` variable (rendered `-` bullet block). Both compose the default system prompt from the bundled `summary.system`, the global `llm.format.plain` and the `summary.output.bullets` blocks (see the prompt-block system below); the notes tool renders the bundled `summary.user` user template (see below). Both accept `SummaryChunkOptions`: `chunkMode?: 'shrink' | 'chunk' | 'auto'` (default `'shrink'`), `outputReserve`, `reserve`, `splitUnit`, and `chunkConcurrency`. When `chunkMode` is `'chunk'` or `'auto'` and the chapter body exceeds the model's per-call budget, the body is split semantically, each chunk is processed independently, and the results are merged. Chunking metadata is stored in `summaryChunks` / `summaryNotesChunks` variables.
- `entities.ts` — `entitiesTool` / `createEntitiesTool` → `entities` variable
- `schema.ts` — `schemaTool` / `createSchemaTool` → `schema` variable (mermaid)
- `metadata.ts` — `metadataTool` / `createMetadataTool` → `metadata` variable
- `vocabulary.ts` — `vocabularyTool` / `createVocabularyTool` → `vocabulary` variable, `knownWords` variable

Each calls `runPromptWithRetry` (`schema/llm.ts`), which wraps `chatCompletionSingle` from
`openrouter-tool.ts` against `ctx.run.global.routerUrl`. Shared pieces: `schema/doc.ts` (chapter parsing,
prompt rendering, CSV/table parsers, mdshape round-trip check) and `schema/llm.ts` (retry loop guard).

**Bundled prompts** (`core/bundled-prompts.ts`): `packages/tools/prompts/*.md` is compiled into
`src/generated/prompts.ts` by `scripts/gen-prompts.mjs` (wired into the package `build` / `typecheck` /
`test` scripts), so prompt texts ship inside `dist` and the single-file `mt` CLI bundle with no runtime
fs reads. `loadBundledPrompt(name)` / `listBundledPrompts()` expose them; `llm-prompts.ts` registers each
one as a prompt-registry default (`summary.system`, `summary.user`, `summary.output.bullets`, `translate.system`,
`translate.output.<mode>`, the global `llm.format.<mode>` blocks, …), overridable like any other default.
`tests/bundled-prompts.test.ts` keeps the generated module in sync with the md sources.

**Prompt-block system** (`core/prompt-blocks.ts`): the 3 work modes (`PromptWorkMode` = `'plain' | 'xml' |
'properties'`, `PROMPT_WORK_MODES`) and the mode machinery are global, shared by every LLM tool family.
`wrapPromptInput(text, mode)` wraps the unit for the user prompt (plain = bare text; xml =
`<result><id>N</id><origin>…</origin></result>` in `<context>`; properties = `N=text` in `<context>`).
`composePromptBlocks(family, mode, vars, { output? })` renders `<family>.system` + the global
`llm.format.<mode>` + `<family>.output.<mode>` (falling back to the single `<family>.output`, or an explicit
named block via `output`, e.g. `'summary.output.bullets'`) into `{ systemPrompt, userPrompt, complete }`;
`complete: false` means a block is missing and the caller falls back to a hand-built prompt.
`buildLlmPrompt(family, { text, mode, vars })` is the text-folding convenience. Structured replies are parsed
by the shared tolerant `parseStructuredReply(reply, 'xml' | 'properties', { valueTag?, unescape? })`
(numeric sort, contiguous 1..N, retryable `StructuredReplyParseError`); `extractXmlResultEntries` /
`extractPropertiesEntries` are its extraction primitives (the proofread tools reuse them with their own
`<text>` / `<proofread>` tags and properties unescaping). `translation-prompt.ts` keeps the deprecated
`TranslateWorkMode` / `TRANSLATE_WORK_MODES` / `wrapTranslationInput` aliases for compatibility.

**Loop guard:** a reply must be non-empty, parse as mdshape, and keep the section's required content (key
terms covered, entities/terms present in the chapter, diagram keyword + edges, metadata counters unchanged).
Rejections are re-prompted with the reason appended, max 3 attempts, then the deterministic fallback (the
value already in the document, else the pre-LLM heuristic) so the run never hard-fails. the `<tool>Llm` variable
records `attempts`, `tokens`, `model`, `fallbackUsed`, `lastFailure`.

**Configuration:** `create*Tool({ model, temperature, maxTokens, systemPrompt, userPrompt, maxAttempts,
routerUrl, call })`, default model `openai/gpt-4o-mini`; per-envelope overrides via `schemaDocLlm` variable and
`<key>Prompt` / `<key>SystemPrompt` variables. `call` (`SchemaDocLlmCall`: `(input, ctx) =>
Promise<ChatCompletionOutput>`) replaces the router-proxy request with a custom backend. Without `call`,
`runPromptWithRetry` consults the process-level pick (`resolveProcessLlm` — installed mock or the
`MT_LLM_TOOL` backend) before falling back to the router proxy. Templates render `{{title}}`,
`{{body}}`, `{{chapter}}`, …
Batched envelopes store per-item results in the `<key>ByItem` variable.

- `schemaDocWriter` — persists to `schema-doc://` target (pure, no LLM call)

Envelope type: `SchemaDocEnvelope`.

### `translate-text.ts`

- `translateText` / `createTranslateText(opts)` — composable translation tool (slots `prepare, fit, call,
  parse, emit`). Default `call` backend POSTs `/api/translate` on the MT router proxy (legacy behaviour and
  error messages kept); `backend: 'llm'` routes through the LLM toolkit (`resolveLlmConfig` provider,
  prompts `translate.system` / `translate.user`). Options: `TranslateTextOptions` (`targetLang`, `backend`,
  `llm`, `routerUrl`, `prompts`); legacy `TranslateToolConfig` type kept for compatibility.
  `llmTranslate` / `createLlmTranslate(options)` (`llm-translate.ts`) share this one implementation with the `llm` backend and accept the same chunk options.
  `chunkMode?: 'shrink' | 'chunk' | 'auto'` (default `'shrink'`) plus `outputReserve`, `reserve`, `splitUnit`,
  and `chunkConcurrency` enable budget-aware chunk translation: oversized text is split, translated chunk by
  chunk, and merged with paragraph separators. Chunk metadata is stored in the `translateChunks` variable.

### `core/chunk-processor.ts`

Shared budget-aware chunk processing used by every LLM tool listed under chunk-mode coverage below.

- `resolveChunkBudget({ ctx?, input?, llmConfig? })` → `ChunkBudget | null`. Computes a per-call input budget
  from the model context limit (via `modelContextLimit` / `resolveContextConfig`), requested `outputReserve`,
  reasoning reserve (`estimateReasoningReserve`), prompt `overhead`, and a safety `reserve`. Returns `null` when
  no context limit can be determined.
- `shouldChunkText(text, budget, count?)` — true when the text alone exceeds the per-chunk input budget.
- `adaptiveSemanticChunks(text, budget, { unit?, count?, overlapChars? })` — splits text into coherent chunks
  that fit the budget, falling back from paragraphs → sentences → lines → words → characters as needed.
- `processChunks({ chunks, process, merge, concurrency? })` — processes every chunk and merges the outputs.
- `processTextInChunks({ text, budget, process, merge, split?, count?, concurrency? })` — high-level helper
  that splits, processes, and merges in one call.
- `groupItemsToBudget({ items, budget, weigh, render })` — groups arbitrary items under a budget (used by the
  XML proofreader to batch `<result>` blocks).
- `withTextChunks(tool, { budget, mode?, split?, count?, concurrency?, record? })` — decorator that adds
  chunk/auto mode to any `{ text }`-in/`{ text }`-out tool. Records chunk metadata under `VAR_CHUNK_PROCESSOR`
  (`chunkProcessor` variable) when chunking runs.

Budget math: `inputBudget = contextLimit - outputReserve - thinkReserve - overhead - reserve`. Reasoning-family
models (`o1`/`o3`/`o4`, `deepseek-r1`, `qwq`, `claude-4`) reserve headroom for thinking tokens. The default mode
for every affected tool remains `'shrink'` (single call); opt into chunking with `'chunk'` or `'auto'`.

**Which mode?** `shrink` (default) - one call, the gate `fit` slot trims the prompt; cheapest, may lose text on
oversized input. `chunk` - always split to budget-sized chunks, process each, merge; most thorough, most calls.
`auto` - compute the budget first, chunk only when the text exceeds it, else one call (best general choice for
long chapters). Chunk metadata (`chunks`, `limit`, `inputBudget`, `model`) lives in a variable per tool
(see the coverage table). Merge strategies are per tool (also in the table).
`estimateOverhead(...promptParts)` and `DEFAULT_OUTPUT_RESERVE` are the single source of overhead/reserve defaults.
Token counts use tiktoken (`countTextTokens`); providers differ, so budgets are approximate (`reserve` absorbs drift).
`normalization/text-splitter.ts` is a pipeline Tool that emits chunks; `chunk-processor` is a library used inside
LLM tools - kept separate on purpose.

**Shared dispatcher.** `runChunkedText({ mode, text, budget, single, chunk, merge, splitUnit?, concurrency? })`
decides single call vs split -> process -> merge on top of `processChunks`; `resolvePromptBudget(ctx, resolved,
{ outputReserve, reserve }, promptParts)` builds the budget (overhead from the prompt parts rendered with an empty
text slot); `ChunkModeOptions` / `ChunkMode` / `toChunkRecord` are the common option and metadata shapes. Every
tool below supplies only its prompts plus a merge strategy; `proofread` / `proofread-xml` run their group XMLs
through `processChunks` directly.

**Chunk-mode coverage** (all take `ChunkModeOptions`: `chunkMode`, `outputReserve`, `reserve`, `splitUnit`,
`chunkConcurrency`; default `'shrink'`):

| Tool | Variable | Merge |
|---|---|---|
| `summary`, `summary-notes`, `llm-summary` (wraps `summary`) | `summaryChunks`, `summaryNotesChunks` | join / dedupe + cap |
| `proofread`, `proofread-xml` | `proofreadChunks`, `proofreadXmlChunks` | by id |
| `translate-text`, `llm-translate` (`createLlmTranslate(opts)`) | `translateChunks` | join in order |
| `entities` | `entitiesChunks` | dedupe by name, re-index, cap 200 |
| `vocabulary` | `vocabularyChunks` | dedupe, cap `limit` |
| `llm-typo-fix` | `llmTypoFixChunks` | join with blank line; a chunk whose reply changes its line count keeps its original text, `llmFixed` is true only when every chunk applied |
| `glossary-llm` stage A (`extractGlossaryWithLlm`) and stage C (`enrichTermWithLlm`); threaded through `glossary-extractor` options | result `chunks` field | entries merged by name (references unioned) / bullet lines deduped |
| `chapter-translator` (`createParagraphTranslator`) | `translateChunks` (from the inner translator) | default translator becomes `createTranslateText({ chunkMode, backend })` so an oversized paragraph is split; ignored when a custom `translate` is passed |

In glossary stages `shrink` keeps the historical `maxChars` truncation; `chunk`/`auto` send the full corpus sized by
the token budget. A fixed `userPrompt` override carries no corpus text, so those stages stay single-call.

**Not chunkable (left shrink-only on purpose):**

- `normalization/schema/metadata.ts` - output is one measured row (counters of the whole chapter, validated against
  ground truth); the body is not what the model produces, chunk replies could not be merged meaningfully.
- `normalization/schema/schema.ts` - output is one whole-document mermaid diagram; merging per-chunk diagrams would
  yield a different, non-faithful structure.
- `glossary-llm` stage B (`relateTermWithLlm`) - prompt is a term plus short name lists, no document text.
- `title-translator` - input is a single title line.

Translate-chunk dedupe stays out of scope (deliberate): chunks are joined in order without dedupe. The
`token-splitter` boundary is unchanged: `normalization/text-splitter.ts` is a pipeline Tool, `chunk-processor` a
library.

### `modification/proofread.ts`

- `proofreadTool` / `createProofreadTool(options)` — LLM proofreading of plain text; splits text into paragraphs,
  sends XML to the model, and reconstructs the corrected text. `proofreadXmlTool` / `createProofreadXmlTool(options)`
  is the lower-level sub-tool that accepts/returns the raw XML. `proofreadPropertiesTool` uses Java properties
  format. All support `ProofreadChunkOptions` (`chunkMode`, `outputReserve`, `reserve`, `splitUnit`,
  `chunkConcurrency`) with default `'shrink'`. In `'chunk'`/`'auto'` mode, paragraphs or XML `<result>` blocks are
  batched to fit the per-call budget and proofread concurrently on the shared `processChunks` loop; the result is reconstructed by id. Chunk metadata
  is stored in `proofreadChunks` / `proofreadXmlChunks` variables.
