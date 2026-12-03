# sample2 preparation through core options

Status: **Approved** (user request, 2026-12-03).

## Keywords

Keywords: samples/sample2-practical/pipelines/03-preparation.ts, samples/sample2-practical/lib/config.ts, samples/sample2-practical/lib/input.ts, packages/tools/src/verification/chapter-quality.ts, packages/tools/src/verification/chapter-signals.ts, packages/tools/src/modification/preprocess.ts, @normalized, @chapters

## Problem

`03-preparation.ts` imports three sample helpers:

- `expandUri` resolves `@normalized` for the quality artifact.
- `properNounSources` builds the proper-noun corpus paths.
- `readPreprocessGlossary` reads `chapters/glossary.json` for gender pins.

The helpers duplicate mt.json alias resolution and the `chapters/` layout. They hide the data
flow from the pipeline.

## Decision

Move the three lookups into the owning tools. The sample passes mt.json aliases.

1. `@mt/tools` `chapter-signals.ts` exports `properNounSourcesOf(chaptersDir)`.
2. `createCollectChapterQuality({ names })` accepts
   `() => ReadonlySet<string>` or `{ chaptersUri?, chaptersDir? }`.
3. `createWriteQualityTool({ source })` accepts `string | (() => string)`. A string expands as a
   URI alias at invoke time.
4. `createPreprocessChapterTool({ glossaryUri })` resolves the chapter directory and reads
   `glossary.json` lazily. A missing or malformed file means no pins. The `glossary` thunk still
   wins.

The sample then uses:

```ts
createCollectChapterQuality({ names: { chaptersUri: '@chapters' } })
createWriteQualityTool({ source: '@normalized', chaptersSubdir: 'normalized' })
createPreprocessChapterTool({ glossaryUri: '@chapters' })
```

Delete `samples/sample2-practical/lib/config.ts` and `lib/input.ts`: no consumer remains.

## Scope

`packages/tools`, `samples/sample2-practical`, and the tool steering docs.

## Done when

- The sample imports nothing from `../lib/config.js`.
- `lib/config.ts` and `lib/input.ts` are gone.
- New unit tests cover the three options.
- Sample quality and preprocess tests pass.
- Typecheck and lint pass.
