# Normalized flow — simplification (phase 01 owns the deterministic part)

Status: **Approved** (2026-12-01, owner). Builds on [normalized-book.md](normalized-book.md).
S3 (in place): `seedPrepared` copies `@normalized` into `@prepared` through the pruning
`@prepared-out` alias (deterministic, cheap) before the conditional preprocess, so a `translate`
verdict still leaves the whole book for the translation input; preprocess repairs `@prepared` in
place (copy-on-write, `@normalized` untouched) and one `fixate` pass splits it. `fixateBase`,
`fixateClean` and the `@clean` alias are gone.
Scope: `samples/sample2-practical` (+ `@mt/tools` only where a slice says so).

## Keywords

Keywords: samples/sample2-practical/pipelines/01-normalization.ts, samples/sample2-practical/pipelines/03-preparation.ts, samples/sample2-practical/pipelines/04-translation.ts, samples/sample2-practical/lib/config.ts, samples/sample2-practical/mt.json, @normalized, @clean, @prepared, @en-chapters

## Problem

After `normalized-book.md` the book has one canonical md copy (`@normalized`), but 03 still:

1. reads `glossaryIndex` and 04 titles from the legacy `chapters/en/` (`@en-chapters`, made by `extractEn`);
2. reads `stats.json` and `names.json` through `lib/config.ts` helpers (`readRatioToMean`,
   `properNounSources`, `qualityRootPath`, `statsPath`) — a backwards dependency on JSON side files;
3. needs two fixate passes (`fixateBase` over `@normalized`, `fixateClean` over `@clean`) to merge
   the cleaned chapters.

## Design (each phase reads only the previous phase's md files)

### S1 — drop the legacy `en/` copy

- Delete `extractEn` (01) and the `@en` / `@en-chapters` aliases; `@ru` / `@ru-chapters` stay.
- `glossaryIndex` (03) and the title pipelines (04) read `@normalized`.
- Remove `lib/config.ts` helpers that became unused.

### S2 — stats signals move into 01

- CPU-only quality signals that need nothing but the book (ratio to mean, length, repetition) are
  computed at the end of 01 and stored in each normalized chapter's frontmatter.
- The proper-noun signal needs NER, so it stays in 03 (after `ner` + `glossary`) and appends to the
  same frontmatter. `quality.json` (gate artifact) is still written by 03 from those md fields.
- Delete `readRatioToMean`, `readStatsArtifact`, `statsPath`; 03 no longer reads `stats.json`.
- Check first that the chapter parsers/assemblers (04, `@mt/tools` chapter docs) tolerate the new
  frontmatter keys.

### S3 — preprocess in place, one fixate

- `seedPrepared` copies `@normalized` → `@prepared` (`@prepared-out`, `?prune=true`) before the
  gate, so a `translate` verdict still leaves every chapter for the single `fixate`.
- Preprocess writes the corrected chapter into `@prepared` (copy-on-write; `@normalized` untouched).
- One `fixate` pipeline over `@prepared` replaces `fixateBase` + `fixateClean`; `@clean` goes away.
- The `filter://gate/preprocess` skip on a `translate` verdict is unchanged (lazy no-op).

## Ownership (parallel worktrees, merge order S1 → S3 → S2)

| Slice | Main files | Tests |
|---|---|---|
| S1 | 01, 03 (`glossaryIndex`), 04, `mt.json`, `lib/config.ts` | extract-en, glossary-index, translate-titles |
| S3 | 03 (`preprocess`, `fixate*`), `mt.json`, README | preprocess, preprocess-e2e, phases |
| S2 | 01, 03 (`quality`), `lib/config.ts`, `packages/tools` if a tool changes | quality, preprocess gate, tools unit |

Each slice: failing test first, scoped verification, conventional commit, no merge (the
coordinator rebases and fast-forwards).

## Done when

- `pnpm exec vitest run` green in `samples/sample2-practical`; `pnpm typecheck:samples`,
  `pnpm exec biome check`, `pnpm lint:md`, `pnpm lint:size` green.
- No `@en-chapters`, `fixateClean`, `readRatioToMean`, `stats.json` read in 03.
- README / `docs/guiding/samples.md` describe the new flow.
