# Normalized book — one md-only source after phase 01

Status: Implemented (runs 1–3 done). Run 1 moved the split/renumber emit to `normalized/` md
(`@mt/tools` + sample 01/02); runs 2/3 switched preparation and translation to the literal
`@normalized` / `@clean` aliases and deleted the leftover `chapter-map` readers
(`readChapterMap`/`splitProduced` were dead code — no package imported them — and were removed
with their tests; the fixtures now write the normalized md book instead of a map). Superseded in
part by [normalized-flow-simplify.md](normalized-flow-simplify.md): S3 removed the `@clean` alias
and the two fixate passes; preparation now seeds `@prepared` from `@normalized`.

## Problem

Phase 01 produced two side artefacts (`schema/stats.json`, `schema/chapter-map.json`) and wrote
split chapters to `chapters/split/` only when a chapter was oversized. Every later phase had to
probe the side JSON to decide whether to read the book directory or the split directory
(`lib/config.ts` `hasSplit()` / `qualitySourceUri()` / `bookSource()`). The book was therefore not
a single, static source: its location depended on a derived JSON file.

The goal is one canonical, md-only normalized book produced in phase 01, at a fixed alias, so
later phases read one static URI and never consult a split map.

## Design

### Phase 01 (CPU only, no LLM)

```text
books/book2
  → filter://non-empty
  → filter://min-length/<MIN_CHAPTER_CHARS>
  → stats (batch)            → chapters/schema/stats.json
  → split-chapter (batch)    (per-chapter series split, identity when not oversized)
  → write-split-outputs      (renumber the whole book 1..N)
  → chapters/normalized/chapter<N>.md   (@normalized)
```

- `clean` (junk filters) additionally writes `chapters/clean/chapter<N>.md` (`@clean`), the flat
  layout the preprocess branch already expected.
- `writeSplitOutputs` **always** emits the full renumbered book, split parts and whole chapters
  alike. The identity case is a renumbered copy, never an empty directory and never a skipped
  write. It no longer emits `schema/chapter-map.json`.
- `stats.json` stays: the series splitter needs `book.threshold`, and the quality gate reads the
  ratios.
- `MIN_CHAPTER_CHARS` resolves through `lib/config.ts#minChapterChars()` (env →
  `filter.minChapterChars` → core default) exactly as in the old 02 sample.

New `mt.json` aliases:

| Alias | URI |
|---|---|
| `normalized` | `chapter://./chapters/normalized` |
| `clean` | `chapter://./chapters/clean` |

No `schema/chapter-map.json` is produced or consumed by the new flow. Provenance needed by a
future consumer goes into chapter frontmatter (`orig`, `part`, `of`) rather than a side JSON;
nothing in run 1 needs it, so no frontmatter is added yet.

### Why `filter://series-filter` is not a gate in 01

`filter://series-filter` (aka `chapter-longer-than-avg?factor=1.5`) **drops** every chapter at or
below the threshold. Running it before the split would discard the normal chapters and make a
full-book write impossible. The splitter already applies the same 1.5x decision per chapter: it
reads `book.threshold` from `stats.json` and returns `[whole]` for a non-oversized chapter. The
threshold math is shared through `@mt/common`, so the filter and the splitter cannot drift.

The filter therefore remains a standalone demo in `02-filtering.ts` (`seriesFilter`), where
keeping only oversized chapters is the point.

### Phase 02 decision

`02-filtering.ts` previously duplicated the stats + split + chapter-map machinery. It is now
reduced to the two filter demos:

- `cleanup` — `non-empty` → `min-length` → `.filter(cb)` → `chapters/filtered/cleanup/`.
- `seriesFilter` — `non-empty` → `min-length` → `filter://series-filter` →
  `chapters/filtered/series/` (renamed from `seriesSplit`; it no longer splits).

The canonical split/renumber lives only in 01. `mt.json` still lists both pipeline modules;
`package.json#runner:filter-series` now points at `seriesFilter`.

## Consumers of `chapter-map` found

| Location | Symbol | Run-1 disposition |
|---|---|---|
| `packages/tools/src/normalization/chapter-split.ts` | `writeSplitOutputs` emitter | stops emitting; writes `normalized/` |
| same | `serializeChapterMap` | deleted |
| same | `readChapterMap`, `splitProduced`, `ChapterMap`, `ChapterMapEntry` | `readChapterMap`/`splitProduced` deleted in run 3 (dead code — no importer left); `ChapterMap`/`ChapterMapEntry` kept as the internal `SplitPlan.map` shape |
| `samples/sample2-practical/lib/config.ts` | `chapterMap()`, `hasSplit()`, `qualitySourceUri()`, `bookSource()`, `qualityChapterSource()` | deleted in run 3; every `.from()` names a literal alias |
| `samples/sample2-practical/tests/split.test.ts` | reads the map, `hasSplit` test | rewritten to read `chapters/normalized/` |
| `samples/sample2-practical/tests/filtering.test.ts` | asserts map + `split/` | rewritten for the filter demos |
| `samples/sample2-practical/tests/dirty-book.ts` | wrote an identity map fixture | run 3: fixture writes the normalized md book (`chapters/normalized/chapter<N>.md`), no map |
| `samples/sample2-practical/tests/quality.test.ts`, `preprocess.test.ts` | wrote/read map fixtures | run 3: fixtures dropped; `quality.test.ts` asserts the schema dir holds only `quality.json` + `stats.json` |
| `docs/guiding/samples.md`, `samples/sample2-practical/README.md` | artefact tables | updated in run 3 for `fixateBase`/`fixateClean` and the md-only book |
| `docs/steering/structure.md`, `docs/plans/bookkit-to-tools.md`, `docs/plans/T240-*.md`, `docs/roadmap.md` | mention exports/artefact | left: functions still exist / historical plans |

## Migration list

Run 1 (this change):

1. `@mt/tools` `writeSplitOutputs` emits `normalized/chapter<N>.md` for the whole book; no map.
2. `planSplit` always builds the file list (identity included); `serializeChapterMap` removed.
3. Sample 01: `extractEn` → `clean` → `stats` → `split`; 02: `cleanup` → `seriesFilter`.
4. `mt.json`: `@normalized`, `@clean`; `.gitignore`: `chapters/normalized/`.
5. Sample tests + README + `docs/guiding/samples.md`.

Runs 2/3 (done):

1. Preparation/translation sources switched to `@normalized` / `@clean` (literal aliases only).
2. `lib/config.ts#chapterMap/hasSplit` and the `qualitySourceUri`/`bookSource` split branching
   deleted.
3. `readChapterMap`/`splitProduced` and the chapter-map fixtures in 03/04 tests deleted.
4. `fixateBase` (pruning `@prepared-out`, whole book) + `fixateClean` (non-pruning `@prepared`,
   overwrites repaired chapters by number, no-op on a `translate` verdict) replaced
   `fixateChunks`; covered by `preprocess.test.ts` / `preprocess-e2e.test.ts`.

## Tests

```bash
pnpm --filter=@mt/tools exec vitest run src/normalization/chapter-split.test.ts
cd samples/sample2-practical && pnpm exec vitest run tests/split.test.ts tests/filtering.test.ts tests/phases.test.ts
```

- `chapter-split.test.ts`: identity plan now has files; `writeSplitOutputs` emits
  `normalized/chapter1..3.md` and no `chapter-map.json`; the no-units guard still throws.
- `split.test.ts`: identity copy is byte-identical to the source chapters; a middle oversized
  chapter is split, later ids shift by `parts - 1`, headings renumber; reruns are byte-identical;
  the fixture never touches the real sample artefacts.
- `filtering.test.ts`: cleanup drops empty/stub/blank chapters; `seriesFilter` keeps only the
  oversized chapter; rerun deterministic.
- `phases.test.ts`: normalization process is `extract-en`, `clean`, `stats`, `split`.

## Non-goals / risks

- `chapter-map.json` readers in `lib/config.ts` still run in run 1 but always see the identity
  case, because the file is no longer written. That is intentional until runs 2/3 switch the
  consumers to `@normalized`.
- Normalized chapters keep their H1; no frontmatter is added, so translation/parity inputs are
  unchanged.
