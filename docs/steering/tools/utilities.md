# Tools — formatting, fs, docker, languagetool, splitters

> Part of [the tools steering doc](../tools.md).

## Formatting, fs, docker, LanguageTool, splitters

### `md-formatter.ts`

- `mdFormatterTool` — reformats markdown with configurable line width. Uses remark/unified under the hood.

### `fs-read.ts` / `fs-write.ts`

The only modules allowed to touch `node:fs`: `fs-read.ts` owns all reads (`readTextFile`,
`readTextFileSync`, `readDirectory`, `isDirectory`); `fs-write.ts` delegates atomic writes to
`@mt/core` (`atomicWriteFile`, temp-then-rename). Everything else in `src/` goes through these two.

### `docker-compose.ts`

- `dockerComposeEmitter(options)` — dev-environment generator tool: renders a `docker-compose.yml`
  (hand-rolled YAML, no yaml dep) with minimal service presets (`services: Array<'ollama' | 'qdrant' |
  'lightrag' | 'languagetool'>` — image/port/volume; the `lightrag` image is a documented placeholder,
  `languagetool` is pinned and loopback-bound) and optional
  top-level docker compose `include:` entries (`include?: string[]`). `outPath?` defaults to
  `./docker-compose.yml`, resolved against `ctx.run.global.project.root`; written atomically via
  `fs-write.ts`. `presets?: Partial<Record<DockerComposeService, DockerComposeServicePreset>>`
  overrides image/port/volume/host/env/memLimit per service. Returns `{ path, services, include }`
  as the item and records `dockerCompose` variable. The parent directory must already exist
  (same contract as `atomicWriteFile`).

### `core/languagetool.ts`

LanguageTool HTTP client for a self-hosted server (loopback only: `MT_LT_URL`, default
`http://127.0.0.1:8010`; no auth, manuscripts never leave the host).

- `LanguageToolClient` — `languages()` (`GET /v2/languages`, returns language codes) and
  `checkText(text, { language?, level?, disabledRules?, disabledCategories?, enabledOnly? })`
  (`POST /v2/check`, **form-urlencoded** body via `URLSearchParams`, `AbortSignal.timeout`).
  Non-2xx throws `LanguageToolError` carrying `status` + response `body`; network/timeout errors
  carry no status (the check tool treats those as retryable).
- `languagetoolHealth(baseUrl?, { fetch?, timeoutMs? })` — readiness probe; never throws
  (mirror of `ollamaHealth`), returns `{ ok, baseUrl, languageCount?, error? }`.
- Types: `LanguageToolLevel` (`'default' | 'picky'`), `LanguageToolMatch`, `LanguageToolReplacement`,
  `LanguageToolContext`, `LanguageToolRule`, `LanguageToolCheckResponse`, `CheckOptions`,
  `NormalizedIssue` (global-offset issue shape).
- `resolveLanguageToolConfig(env, ex?, ctx?)` — `MT_LT_*` env over the tunable-constant chain
  (`MT_CONST_DEFAULT_LT_*` → mt.json `settings.constants.*` → defaults in `src/constants.ts`).

### `core/languagetool-chunker.ts`

- `chunkText(text, { maxChars, overlap? })` — char-offset chunks (`{ id, text, startOffset,
  endOffset }`), splitting paragraph → sentence → hard character split; `overlap` extends a chunk
  backwards into the previous one.
- `mapMatchToIssue(match, chunk, itemIndex?)` — `globalOffset = chunk.startOffset + match.offset`.
- `dedupeIssues(issues)` — drops duplicates from overlapping chunks, keyed by
  `itemIndex:globalOffset:length:ruleId`.

### `core/languagetool-install.ts` / `verification/languagetool-check.ts`

- `languagetoolInstallTool(options?)` / `languagetoolInstall` (TL280, category `pipeline`) — writes
  the compose file through `dockerComposeEmitter` (service `languagetool`, pinned image, port 8010
  bound to **127.0.0.1**, `Java_Xms`/`Java_Xmx`/`mem_limit` configurable), optionally pulls the image
  and runs `docker compose -f <file> up -d` (injectable `docker` runner, `execFile` + argv, never a
  shell string), then probes `/v2/languages` with retry. Returns
  `{ ok, baseUrl, image, languageCount?, composePath, error? }` and records the
  `languagetoolServer` variable. A docker or readiness failure returns `ok: false` with an
  actionable message instead of a silent success.
- `languagetoolCheckTool(options?)` / `languagetoolCheck` (TL281, category `validator`) —
  report-only grammar/style check: reads `itemOf(env)` / `env.items` (string or `{ text }`), chunks,
  one `/v2/check` call per chunk (bounded by `MT_LT_CONCURRENCY`), normalizes + dedupes. Returns the
  report `{ source: 'languagetool', checker, summary: { chunks, issues, durationMs, byCategory },
  issues }` and records the `languagetoolIssues` variable. `reportPath` writes the JSON atomically.
  Retries network errors / timeouts / 429 / 502 / 503 / 504 (max 3 attempts, exponential backoff
  with jitter); 400/404 (invalid language) surface the server error text immediately. The input
  text is never modified.

### `text-splitter.ts`

Splits text at paragraph boundaries respecting a token limit. Uses heuristic token counting (`heuristicTokenCount`).
Unit helpers: `splitParagraphUnits(text)` (blank-line runs, trimmed, blanks dropped) and
`splitLineUnits(text)` (CR/LF, trimmed, blanks dropped).
Also hosts the series splitter (`seriesSplitter` / `seriesSplitTool`) — see below.

### `normalization/entity-splitters.ts`

Reusable splitters for the entity buffers, registered at module load. All of them implement the
single core `Splitter<O>` interface from `@mt/core` and keep their own logic:

- `chunkSplitter` → registered as `chunks` — chapter-document markdown → core `Chunk[]`; ids
  `${chapterId}/chunk-N`, `chapterId` from `meta.chapterId` or `chapter-<frontmatter number>`;
  budget resolved through `resolveChunkSize` (`meta.chunkSize` → option → settings → `MT_CHUNK_SIZE`).
- `paragraphSplitter` → registered as `paragraphs` — `Chunk`/chunk-body string → `Paragraph[]`;
  ids `${chunkId}/paragraph-N`, `chapterId` + `chunkId` from `meta` or the entity.
- `lineSplitter` → registered as `lines` — `Paragraph`/paragraph-body string → `ParagraphLine[]`;
  ids `${paragraphId}/line-N`, `paragraphId` from `meta` or the entity.
- `wordSplitter` → registered as `words` — `ParagraphLine`/line-text string → core `LineWord[]`;
  ids `${lineId}/word-N`, `paragraphId` + `lineId` from `meta` or the entity.
- `chunkTokenSplitter` → registered as `tokens` — `Chunk`/chunk-body string → core `Token[]`
  (the alternate rung); ids `${chunkId}/token-N`, via `tokenizeChunkDetailed`.

Use with `.subflow('paragraphs://')` or the `#` shortcut `.subflow('#paragraphs')` (likewise
`chunks`, `lines`, `words` and `tokens`); both resolve the same registry entry, while bare
`'paragraphs'` is rejected. A splitter subflow whose scheme is an entity buffer also
auto-publishes its output into `<scheme>://<namespace>` for the next stage.
All read the full Exchange and use the unit helpers above, so blank units are skipped.

`normalization/text-splitter.ts` registers `seriesSplitter` /
`createSeriesSplitter({ parts?, targetChars?, shouldSplit? })` under `series` (also `.subflow('series://')` and
`.subflow('#series')`). It is chapter-document aware: the input markdown is parsed with
`readChapterDoc`, and each output part is a new `ChapterDoc` serialized with `writeChapterDoc`.
Default condition is the balanced strategy (`SERIES_SPLIT_STRATEGY 'balanced'`): the meaningful
body must exceed `targetChars` (default `SERIES_SPLIT_TARGET_CHARS`, 10_000 characters; overridable
through the tunable chain — `constants` variable, `settings.constants.SERIES_SPLIT_TARGET_CHARS`,
or env `MT_CONST_SERIES_SPLIT_TARGET_CHARS`), and the
part count is derived as `ceil(bodyChars / targetChars)` so the parts are approximately equal in
size — intended for very big chapters (10k+ chars). An explicit `parts` splits into a fixed number
of parts instead; `shouldSplit(doc)` can veto or force the attempt either way. A sentence is never
cut in half
and whole paragraphs are preferred, so the result may contain fewer than the planned number of pieces. A chapter that does not pass is returned unchanged as
one item, with no series metadata added. Split parts keep `number` and `warnings`, set
`title` to `<original title> N`, use `series` from the existing frontmatter or the original title,
and repartition the body paragraph-first, sentence-safe via `splitReadableParts`: whole paragraphs
when possible, otherwise whole sentences — never half a sentence or word. Decorative-only lines
(`---`, `***`, `___`, …) are dropped so a split part is never separator-only. The legacy `seriesSplitTool` / `createSeriesSplitTool` API remains and reuses this logic,
setting the `series` and `partCount` variables only when a split actually happened.

### `normalization/token-splitter.ts`

Fixates source text into stable, token-bounded chunks joined by a `---` separator line; later runs reuse the
separator instead of re-splitting.

- `chunkClean` / `createChunkClean({ separator })` — strips separator + decorative-only lines, collapses blank
  runs; sets `chunkCount` (meta + variable) and `chunkSeparator` variable.
- `chunkSplit` / `createChunkSplit({ separator, chunkSize, reuse, count })` — clean + `splitIntoChunks` +
  `joinChunks`; with `reuse` (default true) text that already contains separator lines is kept as-is. Sets
  `chunkCount` (meta + variable) and `chunkSeparator` variable. Chunk size: `resolveChunkSize` →
  `meta.chunkSize` → tool option `chunkSize` → mt.json `settings.chunkSize` → `MT_CHUNK_SIZE` →
  `DEFAULT_CHUNK_TARGET` (6000).
- Pure helpers: `stripSeparators`, `splitIntoChunks` (paragraph → line → word boundaries, never mid-word,
  never loses/reorders text), `joinChunks`, `parseChunks` (inverse; no re-split).
- Tokenization (alternate descent `chunks -> tokens`): `tokenizeChunk(text, { encoding? })` → `{ tokenId, text }[]`;
  `tokenizeChunkDetailed` also returns `heuristic: boolean`. Uses `gpt-tokenizer` (`encode` + `decode([id])` per
  token); falls back to ~4-char pieces (`heuristic: true`) when the package is unavailable.
