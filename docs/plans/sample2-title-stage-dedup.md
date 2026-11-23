# T355 — sample2 translates titles twice; `translateChapters` ignores `titles.json`

Status: **Approved**. Scope: `@mt/tools` (`batch-title-translator`), `samples/sample2-practical`,
docs. No new tool, no DSL/URI change.

Keywords: titles.json, createBatchTitleTranslator, translateTitles, translateChapters, sample2

## Time

Planned: 1h15m
Breakdown: reuse logic 30m · tests 25m · docs + gates 20m

## Problem

`pipelines/translation.ts` has two title paths:

1. `translateTitles` → `createTitleTranslator` + `createGlossaryTitleTranslator` → `writeTitles`
   writes `chapters/titles.json`.
2. `translateChapters` → `createBatchTitleTranslator` translates the same titles again, and
   `createTranslateOutputs` merges its result over `titles.json`.

Nothing reads the first file. Consequences: title tokens paid twice, and the two stages can
disagree (different prompt shape: plain per-title vs one xml batch, so the LLM cache does not
dedupe either).

## Decision

Make `createBatchTitleTranslator` reuse `chapters/titles.json` when it exists, matching by the EN
title string, and translate only the entries it does not find. The chapters stage stays
standalone-runnable (no titles file → current behaviour), and the first stage's titles win.

## Implementation

### `packages/tools/src/modification/batch-title-translator.ts`

- Options: add `reuseTitles?: boolean` (default `true`) and `titlesFile?: string`
  (default `'titles.json'`).
- Read `join(options.chaptersDir, options.titlesFile)` when reuse is on. Shape:
  `{ "<n>": { en: string, ru: string } }`. Build `Map<normalizedEn, ru>`; normalize with
  `trim()` (the existing code strips a leading `# ` from inputs, `titles.json` stores the bare
  heading). A missing/malformed file is not an error (log one `[titles]` warn only for malformed).
- For each batch title: reuse the map hit; the rest go into one xml request as today. A batch where
  every title is reused makes **no LLM call**.
- Preserve order and the existing `withItem` batch shape.
- Log one INFO per invoke when reuse happened:
  `[titles] reused <n>/<m> from titles.json`.
- Keep parity lint per title and the retryable errors unchanged.

### Sample

No pipeline change required (default on). Add a comment in `translation.ts` next to
`createBatchTitleTranslator` that titles come from the `translateTitles` stage when present.

### Docs

- `docs/steering/tools.md` batch-title section: reuse contract, matching rule, opt-out.
- `docs/guiding/samples.md` title-stage table: one sentence that `translateTitles` is the source of
  truth for RU titles.

## Tests

- `packages/tools/src/modification/batch-title-translator.test.ts`:
  - all titles present in `titles.json` → zero calls, same output order, item shape unchanged;
  - partial file → one request containing only the missing titles, merged in order;
  - EN title changed (stale entry) → retranslated;
  - malformed `titles.json` → warn + full translation;
  - `reuseTitles: false` → full translation.
- `samples/sample2-practical/tests/translate-chapters.test.ts`: run `translateTitles` first, then
  `translateChapters`; assert the chapters run logs `[titles] reused` (mock prompt log must not
  contain a second title-batch prompt).

## Done when

- `pnpm --filter=@mt/tools exec vitest run src/modification/batch-title-translator.test.ts` green.
- `pnpm -C samples/sample2-practical test` green.
- `pnpm typecheck && pnpm lint` green.
- Do not commit; leave changes in the worktree for the coordinator.
