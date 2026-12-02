# sample2 declarative normalization

Status: **Approved** (user request, 2026-12-02).

## Problem

`sample2-practical` carried imperative threshold and stats-path glue in `lib/config.ts`. Every
new book project would copy `minChapterChars()` and `bookMeanBodyChars()`. The pipelines can
resolve both values through `@mt/core`, `@mt/filters`, `@mt/tools` and mt.json.

## Decision

- Add `filter://chapter-min-length` (FT019). Its `prepare` hook resolves
  env `MT_MIN_CHAPTER_CHARS` → mt.json `filter.minChapterChars` →
  `DEFAULT_MIN_CHAPTER_CHARS` before the first decision. Blank values fall through; present invalid
  values throw.
- Move stats-path resolution and `readStats` into the internal `normalization/stats-path.ts`
  helper.
- Let `createCollectChapterQuality({ ratioToMean })` accept `{ statsUri, statsFile? }` and read
  `book.mean` lazily from that artefact.
- Replace the sample constants and helpers with the builtin filter and the URI-backed ratio.
- Keep sample `lib/config.ts` for project paths and glossary policy only.

## Scope

`packages/filters`, `packages/tools`, `packages/core` constant comment, `sample2-practical`
pipelines, its README and tests, and the filter/tool steering docs.

## Done when

- Both sample pipelines use `filter://chapter-min-length`.
- Phase 01 uses `ratioToMean: { statsUri: '@schema' }`.
- No sample-local `minChapterChars` or `bookMeanBodyChars` remains.
- Filter resolution and stats-URI ratio tests pass.
- Typecheck, the targeted test set and documentation checks pass.
