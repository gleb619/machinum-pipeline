# T559 — the translate log line must count the injected terms

Status: **Planned**. One log field, one helper, one test; no public API change.

## Keywords

Keywords: translation-stage/tool.ts,translation-prompt.ts,usedTermIds,pinnedTerms,translation-stage/chapter.ts,log line terms=N,glossary,exports/normalization.ts

## Goal

`[translate] chapter=N terms=M` must report how many glossary entries the chapter's prompts
actually inject, not how many the book-wide glossary holds. Today the number is the glossary
pool size, the same on every chapter, so it says nothing about the chapter that was translated.

## Verified facts

- The line is logged in `packages/tools/src/normalization/translation-stage/tool.ts:356`:
  `ctx.run.logger.info(`[translate] chapter=${n} terms=${pinnedTerms(glossary).length}`)`. It runs
  once per chapter, before the chapter is translated (line 353 loads the glossary for that
  chapter).
- `pinnedTerms` (`packages/tools/src/normalization/translation-stage/chapter.ts:19`) returns every
  glossary term with an RU rendering. Its size depends on the book, not on the chapter, so the
  logged number repeats for every chapter of a run.
- What the prompt injects is per unit: `buildTranslationPrompt`
  (`packages/tools/src/normalization/translation-prompt.ts:320`) takes `usedTermIds(input.text,
  glossary)` — the `<term id>` tags of the unit, or the occurrence scan of its text when the unit
  is untagged — and splits them into the terms with an RU rendering and the ones without. Locked
  terms are added on top, whether the unit uses them or not (`translation-prompt.ts:327`).
- `usedTermIds` lives in `packages/tools/src/normalization/translation-prompt.ts:171`.
- `translation-prompt.ts` is exactly 600 lines — the size gate's error limit is "more than 600",
  so one added line there turns the gate red. `translation-stage/chapter.ts` is 93 lines and
  `translation-stage/tool.ts` is 435, both with room.
- `translation-prompt.ts` imports only `../constants.js`, `../core/prompt-blocks.js`,
  `./term-tagger.js` and `./term-timeline.js`. It does not import `translation-stage/*`, so
  `translation-stage/chapter.ts` can import `usedTermIds` from it without an import cycle.
- `packages/tools/src/exports/normalization.ts` re-exports named lists from
  `../normalization/translation-prompt.js` (line 261) and `../normalization/translation-stage.js`
  (line 412). A new helper stays out of those lists, so the package's public surface does not
  change.
- The existing test `packages/tools/src/normalization/translation-stage/tool.test.ts:177` asserts
  `[translate] chapter=1 terms=1`. Its fixture holds one glossary term and the chapter text uses
  it, so the injected count is 1 too: the expectation stays valid after the fix.

## Steps

- [ ] Add a helper that counts the glossary entries one chapter injects: the terms the chapter
  text uses (`usedTermIds`) plus the locked terms, counted once. Put it in
  `packages/tools/src/normalization/translation-stage/chapter.ts`, next to `pinnedTerms`, and
  import `usedTermIds` from `../translation-prompt.js`. Do not add lines to
  `translation-prompt.ts` — it sits exactly on the 600-line limit.
- [ ] Log that count in `packages/tools/src/normalization/translation-stage/tool.ts` (line 356),
  in place of `pinnedTerms(glossary).length`. The log shape stays
  `[translate] chapter=N terms=M`.
- [ ] Keep the new helper out of `packages/tools/src/exports/normalization.ts`: the barrel lists
  names explicitly, and the package's public surface must not change.
- [ ] Extend `packages/tools/src/normalization/translation-stage/tool.test.ts`: a fixture with two
  pinned glossary terms where the chapter text uses only one must log `terms=1`, not `terms=2`.
  The test fails on the current code (it logs the pool size) and passes after the fix.
- [ ] Run the gates: `pnpm exec vitest run packages/tools/src/normalization/translation-stage/tool.test.ts`,
  `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm lint:size:ts`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Rename the field to `pool=N` and add `injected=M` | Two numbers for one chapter invites reading the wrong one; the row asks for the injected count. |
| Count the terms of the whole book and divide | The count must describe the chapter that was translated. |
| Log the count of the last prompt only | The prompts are built per line or block; a chapter-level number is what the log line claims to be. |
| Move the helper into `translation-prompt.ts` | That file is exactly on the 600-line error limit of the size gate. |

## Done when

- `pnpm exec vitest run packages/tools/src/normalization/translation-stage/tool.test.ts` exits 0,
  and the new case fails on the pre-fix code.
- The log line of a chapter that uses one of two glossary terms reads `terms=1`.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm lint:size:ts` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 25m
Estimated: 6m18s
<!-- provenance: row=154de37f3aaf -->
