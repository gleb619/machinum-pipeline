# Translation context slots + chunk flow (sample2 rework)

Status: **Design — awaiting approval**. Scope: `@mt/tools` (translation-stage, one new planner
tool), `samples/sample2-practical` (four pipeline files + `mt.json`), docs. No new package, no
DSL op, no new URI scheme, no new core API.

Naming: business-entity slots of the translate tool are called **context slots** everywhere in
code/docs. They never use the `slot://` template naming (docs/plans/slot-scheme.md) — that stays
reserved for git/metrics pipeline templates.

## Keywords

Keywords: translation-slots-chunks, context slot, TranslateSlot, translateSlots, chunks://, entity
buffers, batch://, createChapterBodyTranslator, createBatchTitleTranslator, tagWithGlossary,
chunk-processor, resolveChunkBudget, estimateReasoningReserve, createSplitChapterTool,
translate.budget, T184, titles.json, chapter://, sample2-practical

## Time

Planned: 9h30m
Breakdown: T1 1h30m · T2 2h · T3 1h30m · T4 1h30m · T5 1h30m · T6 1h · T7 30m · T8 1h

## Goal

1. Rework `samples/sample2-practical/pipelines/translation.ts` so the body flow is chapter-based:
   `.from('chapter://…')` → `.subflow('chunks://…', chunkPipe)`. Each chunk carries its **context
   slots** (summary, glossary, vocab, ner, priorTerms — the artefacts preparation already writes
   under `chapters/schema/`) loaded **before** the LLM call. Zero-slot translation must still
   work; slots only raise quality.
2. Context slots become a first-class, budget-aware option of the body translator: name, loader,
   token budget, priority; absent artefact = slot skipped (today: warn + empty block); when the
   prompt budget is tight, slots shrink by priority. Integrates with the existing
   `prompt-blocks` / `llm-context` / T184 `chunk-processor` budget code.
3. Titles flow becomes separate: `.from('chapter://…')` → `.subflow('batch://?size=5',
   titlePipe)` → translated RU titles pasted back into each ru chapter file
   (frontmatter/heading). The body translator reads the title from chapter meta. The
   `titles.json` read-back path is dropped (migration note below).
4. Normalization/preparation/filtering produce chunk-ready input: junk/ads/typos stripped, parts
   sized so chunk + slots + think reserve fit the per-model budget, budget keys in `mt.json`
   (`translate.budget.*`), extending T184.

## Investigation (what exists)

| Fact | Where |
|---|---|
| Context slots already exist: `TranslateSlot = 'summary' \| 'glossary' \| 'ner' \| 'vocab' \| 'priorTerms'`, `TRANSLATE_SLOTS` order, `translateSlots()` env parse (`MT_TRANSLATE_SLOTS`), strict mode (`MT_TRANSLATE_SLOTS_STRICT=1`) | `packages/tools/src/normalization/translation-stage/slots.ts:40-80` |
| Slot loaders: `loadGlossaryOrEmpty`, `loadChapterSummary`, `loadChapterEntities` (cap 1500 chars), `loadChapterVocabulary` (cap 800 chars); absent file = warn + `''` | `packages/tools/src/normalization/translation-stage/slots.ts:12-37,82-266` |
| Body translator takes `slots?: TranslateSlot[]`; loads all slot data per chapter once per invoke, then translates line-by-line / blocks | `packages/tools/src/normalization/translation-stage/tool.ts:41-100,194-246` |
| Per-line/block prompt assembly with glossary + summary injection, `titleRu` heading replacement, `blockLines`/`maxTokens`/`concurrency` resolved via `resolveTranslateBodyConfig` | `packages/tools/src/normalization/translation-stage/chapter.ts:47-102`, `translation-stage/config.ts` |
| Prompt block composition (`<family>.system`, `llm.format.<mode>`, `<family>.output[.<mode>]`) | `packages/tools/src/core/prompt-blocks.ts:229-262` |
| T184 budget code: `resolveChunkBudget` (`inputBudget = contextLimit − outputReserve − thinkReserve − overhead − reserve`), `estimateReasoningReserve`, `estimateOverhead`, `adaptiveSemanticChunks`, `groupItemsToBudget` | `packages/tools/src/core/chunk-processor.ts:28-127,248-327` |
| Model context table + settings/env resolution | `packages/tools/src/core/llm-context/limits.ts`, `llm-context/config.ts` |
| `chunks://` is an in-memory entity buffer ladder rung: `.subflow('chunks://', pipe)` with `.to('chunks://ns')` inside publishes children; read back via `.from('chunks://ns')`; process-local, no checkpoint, resume replays | `packages/waypoint/src/entity-buffers.ts:11-104` |
| `batch://?size=N` subflow packages `items[]` per batch | `packages/core/src/dsl/builder.ts`, `packages/waypoint/src/batch-scope.ts` |
| Chapter doc with frontmatter title: `readChapterDoc`, `writeChapterDoc`, `titleOf` (last `# ` heading) | `packages/tools/src/modification/chapter-doc.ts`, `translation-stage/title.ts:100-104` |
| Titles today: `chaptersToTitleInputs` → `createTitleTranslator({translate: createGlossaryTitleTranslator})` → `writeTitles` → `chapters/titles.json`; body stage re-reads via `createBatchTitleTranslator` `reuseTitles` | `translation.ts:24-64`, `packages/tools/src/modification/batch-title-translator.ts:124-204`, `packages/tools/src/modification/book-outputs.ts:74` |
| Prep artefacts: summary (`createSummaryTool` → `writeSummaries`), entities (`createGlossaryExtractor`), vocabulary (`defineStatFreq`), glossary, `glossary-index.json`, quality gate, preprocess (typo/ad cleanup) | `samples/sample2-practical/pipelines/preparation.ts:38-162` |
| Chapter split sized by token stats: `createSplitChapterTool` threshold from `schema/stats.json` | `packages/tools/src/normalization/chapter-split.ts:182`, `pipelines/normalization.ts:35-49`, `pipelines/filtering.ts:55-75` |
| Sample settings today: `translate.body.blockLines: 6`, `translate.body.concurrency: 3` | `samples/sample2-practical/mt.json:52-53` |

## Design

### 1. Context slot model

Keep the existing `TranslateSlot` union and loaders. Add a descriptor layer in a new module
`packages/tools/src/normalization/translation-stage/context-slots.ts`:

```ts
export interface TranslateContextSlotSpec {
  /** One of the existing TranslateSlot names. */
  name: TranslateSlot
  /** Renders the slot block; returns '' when the artefact is absent. Existing loaders reused. */
  loader: (args: { chaptersDir: string; chapter: number; ctx: ToolContext }) => Promise<string>
  /** Lower number = shrunk first when the prompt budget is tight. Default: TRANSLATE_SLOTS order. */
  priority: number
  /** Max tokens for the rendered block; over-budget tails are dropped before lower priorities. */
  maxTokens: number
}

export const DEFAULT_CONTEXT_SLOTS: readonly TranslateContextSlotSpec[] = [...] // 5 entries
```

Resolution inside `createChapterBodyTranslator` invoke (replaces the flat `slots.has(...)`
branching in `tool.ts:199-208`):

1. Build the full slot block list via the specs (`''` results are dropped, not warned — absent
   artefact is normal in zero-slot mode; keep `MT_TRANSLATE_SLOTS_STRICT=1` to throw).
2. Compute `slotsBudget` from the T184 budget: `resolveChunkBudget({ ctx, input: { outputReserve,
   thinkReserve: settings 'translate.budget.thinkReserve', overhead: estimateOverhead(system,
   user-without-slots) } })`.
3. If `Σ countTextTokens(block) > slotsBudget.inputBudget`, drop/shrink blocks in `priority`
   order until they fit (entity/vocab renderers already cap by characters; extend caps to
   token-based via a `capTokens` argument).
4. Compose via the existing prompt path: blocks are passed as `vars` into
   `composePromptBlocks('translate', mode, vars)` so `translate.system` decides placement —
   no new prompt family.

`slots?: TranslateSlot[]` stays as the simple selector; new optional `contextSlots?:
TranslateContextSlotSpec[]` overrides descriptors (names still restricted to `TranslateSlot`).
Default with zero artefacts = zero blocks = today's behaviour minus the warns.

### 2. Chunk flow (bodies)

Actual `chunks://` semantics (entity-buffers.ts:26-30): a `chunks://` subflow does not fan out by
itself — the child splits and publishes to a named buffer via `.to('chunks://<ns>')`; the next
stage reads it back. So the body flow is two pipelines sharing one buffer:

```mermaid
flowchart LR
  subgraph planChunks
    A[chapter://./chapters/en] --> B[subflow chunks://]
    B --> C[splitChapterToParts<br/>char-budget sized]
    C --> D[to chunks://body]
  end
  subgraph translateChunks
    D --> E[from chunks://body]
    E --> F[load context slots<br/>per chapter]
    F --> G[createChapterBodyTranslator<br/>chunk = part]
    G --> H[pasteTitle from chapter meta]
    H --> I[to md://./chapters/ru]
  end
```

- `splitChapterToParts` = new tool `createChapterPartSplitter` (`packages/tools/src/normalization/
  chapter-split.ts` next to `createSplitChapterTool`): splits a chapter into parts at paragraph
  boundaries so that `partChars ≤ chunkChars` (§4). Emits one envelope per part with
  `meta.chapterNum`, `meta.partIndex`, `meta.partCount`, original `# ` heading preserved on part 0
  only.
- The body translator is invoked per part (not per chapter). Its per-chapter slot loading is
  memoised per invoke via a small LRU (`packages/tools/src/core/lru-cache.ts`, same pattern as
  `paragraphTranslateSlot` in `chapter-translator.ts:357-360`) so parts of one chapter share one
  slot load.
- Line parity (`lintLineParity`) and the memo still apply within a part; `createTranslateOutputs`
  assembles parts back into a chapter by `(chapterNum, partIndex)` order before writing `ru/`.

### 3. Title flow

```mermaid
flowchart LR
  J[chapter://./chapters/en] --> K[subflow batch://?size=5]
  K --> L[chaptersToTitleInputs]
  L --> M[createBatchTitleTranslator<br/>reuseTitles=false]
  M --> N[pasteChapterTitle<br/>frontmatter + heading]
  N --> O[to md://./chapters/ru]
```

- New tool `createPasteChapterTitle({ chaptersDir })` (`packages/tools/src/modification/`): takes
  `{ chapterNum, titleRu }`, rewrites the matching `chapters/ru/chapter<N>.md` frontmatter
  `title:` and `# ` heading via `readChapterDoc`/`writeChapterDoc` (no-op when the ru file does
  not exist yet — body stage writes it later; heading then comes from `titleRu` in
  `translateTaggedChapter`, chapter.ts:63-68).
- Body stage drops `chaptersToTitleInputs` + `createBatchTitleTranslator` from its child pipe and
  reads the title from the ru chapter doc meta (`titleOf` / `doc.chapter.title`).
- `titles.json` read-back path removed from the sample (see Migration).

### 4. Budget math (per model, in mt.json)

New settings keys (flat, same convention as `translate.body.*`):

| Key | Type | Default | Meaning |
|---|---|---|---|
| `translate.budget.maxChars` | number | `12000` | Model context expressed in RU chars (≈ 3.5 chars/token via `countTextTokens` inverse) |
| `translate.budget.thinkReserve` | number | `estimateReasoningReserve(model)` | Thinking-token reserve, chars |
| `translate.budget.slotsReserve` | number | `25%` of maxChars | Ceiling for all context-slot blocks together |
| `translate.budget.outputReserve` | number | `maxChars / 2` | Reserved for the RU reply |

```text
chunkChars  = maxChars − thinkReserve − slotsReserve − outputReserve − overheadChars
partChars   = chunkChars   (splitter target, paragraph-aligned, hard ceiling)
slotsCeiling = min(slotsReserve, chunkChars / 4)   (slots never starve the body)
```

Resolver `resolveTranslateBudget(ctx, options)` lives next to
`resolveTranslateBodyConfig` in `translation-stage/config.ts`, reusing T184's
`resolveChunkBudget` for the token side (tokens stay the source of truth inside the LLM gate;
chars are the pipeline-facing unit because preparation sizes text in chars). Keys validated like
other settings: invalid → throw naming `settings.translate.budget.<key>`.

### 5. Prep-pipe changes (per file)

| File | Change |
|---|---|
| `packages/tools/src/normalization/chapter-split.ts` | add `createChapterPartSplitter({ budget })` (paragraph-aligned part split, meta `chapterNum/partIndex/partCount`) |
| `packages/tools/src/normalization/translation-stage/context-slots.ts` | new: slot specs, shrink-by-priority, token caps for entity/vocab renderers |
| `packages/tools/src/normalization/translation-stage/tool.ts` | `contextSlots` option; per-part invoke; slot LRU; drop per-chapter `titles` coupling (title from meta) |
| `packages/tools/src/normalization/translation-stage/config.ts` | `resolveTranslateBudget` + `TranslateBudget` type |
| `packages/tools/src/modification/paste-chapter-title.ts` | new tool `createPasteChapterTitle` |
| `packages/tools/src/index.ts` | export the new public symbols |
| `samples/sample2-practical/pipelines/translation.ts` | titles pipe (§3) + two-pipe body flow (§2); delete `writeTitles` import, `createBatchTitleTranslator` reuse, `titles.json` comment |
| `samples/sample2-practical/pipelines/preparation.ts` | append `planChunks` pipe (`.from('chapter://./chapters/en')` → part split → `.to('chunks://body')`), env `MT_TRANSLATE_BUDGET_MAX_CHARS` overridable |
| `samples/sample2-practical/pipelines/normalization.ts` | no change (stats/split stay token-based for the glossary stages) |
| `samples/sample2-practical/pipelines/filtering.ts` | no change (junk/min-length/series filters already guard the translator input) |
| `samples/sample2-practical/mt.json` | add `translate.budget.*` keys per model note in `mt.local.json` |

## API surface

| Name | Kind | Package / file | Test plan |
|---|---|---|---|
| `TranslateContextSlotSpec`, `DEFAULT_CONTEXT_SLOTS` | exported types/const | `@mt/tools` `translation-stage/context-slots.ts` | unit: spec order, loader contract, absent artefact → `''` |
| `contextSlots?: TranslateContextSlotSpec[]` | tool option (public API change → this plan) | `@mt/tools` `translation-stage/tool.ts` | invoke with ctx stub: zero slots → no slot blocks; absent files skipped silently; strict env throws |
| slot shrink-by-priority | behaviour | `context-slots.ts` via `resolveChunkBudget` | unit: over-budget drops lowest priority first; within one block cap by tokens |
| `resolveTranslateBudget`, `TranslateBudget` | exported fn/type | `@mt/tools` `translation-stage/config.ts` | unit: settings > env `MT_TRANSLATE_BUDGET_*` > default; invalid settings throws naming the key |
| `settings.translate.budget.{maxChars,thinkReserve,slotsReserve,outputReserve}` | settings keys | sample `mt.json`, read via `readCtx` | sample IT asserts resolved budget in the `[translate]` log line |
| `createChapterPartSplitter({ budget })` | new tool | `@mt/tools` `normalization/chapter-split.ts` | unit: paragraph alignment, meta fields, partChars ceiling, single-part chapter passes through |
| `createPasteChapterTitle({ chaptersDir })` | new tool | `@mt/tools` `modification/paste-chapter-title.ts` | unit: frontmatter + heading rewrite; missing ru file = no-op |
| body flow rework | sample pipelines | `samples/sample2-practical/pipelines/translation.ts` | `pnpm -C samples/sample2-practical test` |

Import layers respected: everything reusable in `packages/tools/src`; sample only wires. No new
package, no core/waypoint changes (reuses `chunks://` entity buffers as-is). Ownership lint:
`pnpm lint:ownership` must stay green.

Docs required in same change: `docs/steering/tools.md` (context-slot section, budget keys),
`docs/guiding/samples.md` (new flow), `docs/SKILL.md` (`translate.budget.*` keys, `skill-version`
bump + `pnpm --filter=@mt/cli gen:skill`).

## Migration / back-compat

- `chapters/titles.json` is no longer written or read by sample2. One-run migration: a tiny
  `scripts/`-less step is NOT added; instead `createBatchTitleTranslator` keeps its
  `reuseTitles`/`titlesFile` options (default `true`) for other consumers, and the sample passes
  `reuseTitles: false`. Existing `titles.json` files from older runs are simply ignored; deleting
  them is the operator's choice. Documented in `docs/guiding/samples.md`.
- `createChapterBodyTranslator` keeps `slots?: TranslateSlot[]` and all current knobs; `contextSlots`
  is additive. Existing callers (sample1 per-line mock flow) untouched.
- Absent-slot warning behaviour changes: missing artefact now skips silently (zero-slot by
  default). `MT_TRANSLATE_SLOTS_STRICT=1` restores the old throw; operators who relied on the
  warns get the same signal via the resolved-slot log line (`[translate] slots=summary,glossary`).
- `chunks://body` buffer is process-local and reset per stage open — rerunning `planChunks`
  before `translateChunks` in the same `mt` invocation is safe; across separate invocations the
  buffer is gone, so `translateChunks` requires `planChunks` in the same process (enforced by
  `defineProcess([...])` order: preparation → translation).

## Task breakdown

- **T1 (1h30m)** — `context-slots.ts`: specs, shrink-by-priority, token caps; unit tests.
  `pnpm --filter=@mt/tools exec vitest run tests/translation-context-slots.test.ts`
- **T2 (2h)** — `tool.ts` wiring: `contextSlots` option, per-part invoke, slot LRU, resolved-slot
  log; keep all existing tests green.
  `pnpm --filter=@mt/tools exec vitest run tests/chapter-stage-tools.test.ts`
- **T3 (1h30m)** — `resolveTranslateBudget` in `config.ts` + settings keys + env overrides.
  `pnpm --filter=@mt/tools exec vitest run tests/translate-body-config.test.ts`
- **T4 (1h30m)** — `createChapterPartSplitter` in `chapter-split.ts`.
  `pnpm --filter=@mt/tools exec vitest run tests/chapter-split.test.ts`
- **T5 (1h30m)** — `createPasteChapterTitle` + exports in `index.ts`.
  `pnpm --filter=@mt/tools exec vitest run tests/paste-chapter-title.test.ts`
- **T6 (1h)** — sample rework: `translation.ts` (titles pipe + two-pipe body flow),
  `preparation.ts` (`planChunks`), `mt.json` budget keys.
  `pnpm -C samples/sample2-practical test`
- **T7 (30m)** — docs: steering/tools.md, guiding/samples.md, SKILL.md bump + `gen:skill`.
- **T8 (1h)** — gates: `pnpm typecheck && pnpm lint && pnpm test`, `pnpm build:bin &&
  pnpm smoke:bin`, `pnpm lint:ownership`.

## Risks

1. **Chars↔tokens approximation.** RU text tokenizes ~3.5 chars/token; CJK or heavy punctuation
   drifts. Mitigation: T184 `reserve` absorbs drift; keys are per-model operator-tunable.
2. **Entity-buffer resume semantics.** `chunks://` buffers have no checkpoint; a crash replays
   `planChunks`. Parts are deterministic, so replay is idempotent — but a huge book pays the
   split cost twice. Acceptable; documented.
3. **Per-part slot reload.** Without the LRU, N parts of one chapter re-read 5 artefacts each.
   The LRU bounds it; strict mode still validates on first load only.
4. **Title/body ordering.** Titles must be pasted (or known) before body assembly writes the
   heading. Enforced by `defineProcess` order; a missing ru title falls back to the EN heading
   (current `titleOf` behaviour), not an error.
5. **Public API additions** (`contextSlots`, budget keys, two new tools) trigger the API-change
   gate — this plan is the required design; user approval needed before implementation.

## Open questions

1. Should `planChunks` live in preparation or in translation as a first sub-pipe? Design puts it
   in preparation so `translateChunks` is re-runnable without re-splitting; alternatively a
   single translation pipeline with an internal `chunks://` publish/read pair.
2. Is a `chunks://` fan-out subflow (split implicit in the subflow op) worth a core/waypoint
   enhancement later, instead of the two-pipe buffer handoff? Out of scope here; revisit if a
   second sample needs the same shape.
3. `maxChars` default 12000 — confirm against the real `particle-ai/particle-1:free` context
   during T3 measurement (same method as T263's timing table).

## Implementation correction (2026-11-28)

T6 originally re-ran the splitter inside the translation process because the `chunks://body`
buffer is process-local. That duplicated preparation inside `translation.ts` and made the last
phase split the book instead of translating prepared input.

The shipped flow keeps the chunk plan **in the chapter markdown itself**, so there is one source
of truth and no sidecar index:

1. Preparation's `fixateChunks` (`03-preparation.ts`) reads `bookChapterSource()` and runs
   `createChapterPartSplitter()`, which writes each chapter body back with budget-sized parts
   separated by `---` lines. Existing separators are reused, so a rerun is byte-identical;
   `meta.chunkCount` records the part count.
2. The fixated chapter docs go to `@prepared-out` (`chapter://./chapters/prepared?prune=true`).
   `prune` removes stale `chapter<N>.md` on a fresh run, so `MT_ONLY_CHAPTERS=3` cannot leave
   chapters 1–21 behind from an earlier run.
3. `translateChunks` starts from `@prepared-chunks`
   (`chapter://./chapters/prepared?split=chunks`). The `chapter://` source parses the frontmatter
   away, splits the body on `---` with core `parseChunks` and yields one envelope per fixated
   part with `meta.chapterNum` / `meta.partIndex` / `meta.partCount`.
4. Translation only translates: tag glossary terms, load the chapter context slots, translate
   each part, lint parity, then assemble the parts with a blank line. It has no splitter and no
   JSONL source; `chunks://` is not part of this flow.
5. `chapters/schema/chunks/*.jsonl` and the `@chunks-plan` alias are gone. `lint:parity` compares
   `chapters/prepared/en` with `chapters/ru`, because the prepared markdown is the exact text
   that was translated.

Consequence: the fixator normalises each part with `parseChunks`/`joinChunks` (parts are trimmed
and canonicalised to `\n\n---\n\n`). The prepared chapter is therefore the parity baseline,
not the raw extracted chapter. Open question 1 is settled in favour of preparation; translation
never re-splits or preprocesses the book.
