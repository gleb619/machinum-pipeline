# T554 — `book --only 5` must not abort at the glossary stage

Status: **Implemented**. Sample-side fix; no package public API change.

## Keywords

Keywords: run-book.ts, apply-names.ts, applyNamesAfterGlossary, glossary.json, chapters/names.json, 03-preparation.ts, writeGlossary, glossaryExtractor, run-book.test.ts, MT_ONLY_CHAPTERS

## Goal

`pnpm -C samples/sample2-practical run book -- --only 5` must finish the chain (or fail with a
message that names the cause). Today it aborts with `glossary file not found: .../chapters/glossary.json`
right after the glossary stage, because the names table is applied to a glossary file the run never
produced.

## Verified facts

- The chain runs from `samples/sample2-practical/scripts/run-book.ts`. `BOOK_STAGES` (line 25) lists
  the stages; after every stage the runner logs `stage=<name> <status> <ms>` (line 263).
- The glossary stage is followed by `applyNamesAfterGlossary(root, log)` (line 264), which runs only
  when the stage succeeded.
- `applyNamesAfterGlossary` (line 165) tolerates a missing `chapters/names.json` — it logs
  `stage=glossary names-applied=0` and returns. It does NOT tolerate a missing
  `chapters/glossary.json`: `applyNames` (line 171) calls `loadGlossary`, which calls `readJson`
  (`scripts/apply-names.ts` line 90). A missing file throws `glossary file not found: <path>`
  (line 96). The throw escapes `runBook` (line 209) and reaches the CLI handler (line 331), which
  prints `run-book: <message>` and exits 1. That is the abort.
- `chapters/glossary.json` is a generated artefact: `samples/sample2-practical/.gitignore` line 10
  ignores it, so a fresh checkout has no glossary file. `chapters/names.json` is committed.
- The glossary stage writes the file: `pipelines/03-preparation.ts` line 59 builds
  `glossaryChild` (`glossaryExtractor` → `writeGlossary` → `.to('@chapters')`), and `writeGlossary`
  (`packages/tools/src/modification/book-outputs.ts` line 160) emits the write intent
  `subdir: ''`, `filename: 'glossary.json'` (line 193). The `md://` target resolves that to
  `<root>/glossary.json` (`packages/waypoint/src/md.ts` line 91, `resolveOutputPath`), so the file
  lands in `chapters/glossary.json`.
- `glossaryExtractor` reads a batch or a single item alike: `const inputs = (env.items ?? [itemOf(env)]).flat()`
  (`packages/tools/src/normalization/glossary-extractor/tool.ts` line 187). A one-chapter corpus is
  not rejected there.
- The sample's own glossary IT runs the stage with two chapters
  (`samples/sample2-practical/tests/glossary.test.ts` line 11: `MT_ONLY_CHAPTERS: '1,2'`) and asserts
  a glossary with more than five terms. The one-chapter case has no test.
- The sample test harness runs offline: `MT_LLM_TOOL: 'mock'` (`samples/sample2-practical/tests/helpers.ts`
  line 45). A regression test can therefore run the real pipeline without a paid backend.
- The observation came from the T550 implementer on 2026-12-06 and was lost with that worktree; the
  exact abort point was never pinned down. Step 1 reproduces it.
- Reproduction (2026-12-13, worktree t554, `--stages stats,split,glossary --only 5`): the glossary
  stage exits 0 and writes nothing, then `applyNamesAfterGlossary` throws. The stage sees an empty
  corpus: `split` selects source chapter 5 and renumbers it to `chapters/normalized/chapter1.md`
  (`planSplit`, `packages/tools/src/normalization/chapter-split.ts` line 95), and every later stage
  re-applies `MT_ONLY_CHAPTERS=5` to that renumbered `chapter://` corpus, so the source yields zero
  chapters. `glossaryExtractor` and `writeGlossary` handle a real one-chapter corpus correctly
  (verified by running the stage without the selection).
- Tolerance alone is not enough: the full chain then exits 0 and produces no prepared chapters, no
  RU chapters and no book. The runner must pass the post-split stages the ids `split` produced.

## Steps

- [x] Reproduce in the worktree with the mock backend and pin the abort: run the glossary stage with
  one chapter (`cd samples/sample2-practical && MT_LLM_TOOL=mock MT_ONLY_CHAPTERS=5 pnpm run runner:glossary`),
  then check whether `chapters/glossary.json` appears and what the stage logs. Record whether the
  stage exits non-zero or exits 0 without writing the file.
- [x] Make the runner tolerant of a missing glossary file, exactly like the missing names table:
  `applyNamesAfterGlossary` (`scripts/run-book.ts` line 165) checks that `chapters/glossary.json`
  exists and logs `stage=glossary names-applied=0` when it does not. The chain continues.
- [x] Add the regression test to `samples/sample2-practical/tests/run-book.test.ts`: a root with
  `chapters/names.json` but no `chapters/glossary.json`, a stage runner that returns 0, and the
  assertion that the run does not throw and logs `stage=glossary names-applied=0`.
- [x] Keep the failure contract: a glossary stage that exits non-zero must still stop the chain
  (`record.failedStage` set, the CLI exits 1). Add that case to the same test file.
- [x] If the reproduction shows the glossary stage itself fails or writes nothing for a one-chapter
  corpus, fix that root cause in the pipeline or the tool — and keep the public API of `@mt/tools`
  and `@mt/core` unchanged. A change to an exported function, a tool contract or a DSL op needs a
  design under `docs/plans/` and explicit approval first; the sample-side fix alone must already
  remove the abort.
- [x] Run the gates: `pnpm --filter=sample2-practical test`,
  `pnpm --filter=sample2-practical exec vitest run tests/run-book.test.ts`,
  `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm lint:size`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Commit `chapters/glossary.json` | The file is a generated artefact (gitignored); a committed copy would go stale and hide the real gap. |
| Let `applyNames` treat a missing glossary as an empty one | The glossary file is the input of the names pass; silently applying the table to nothing hides a missing stage output. |
| Drop the names pass for `--only` runs | The names pass is what pins the RU names; skipping it changes the output for every partial run. |
| Make `parseChapterSelection` reject out-of-range chapters | The selection is syntax-valid; the corpus decides which chapters exist. That is a core behaviour change and needs the API-change gate. |

## Done when

- `cd samples/sample2-practical && MT_LLM_TOOL=mock pnpm run book -- --label t554 --only 5` no longer
  aborts with `glossary file not found`.
- `pnpm --filter=sample2-practical exec vitest run tests/run-book.test.ts` exits 0 and covers both the
  missing-glossary case and the failing-stage case.
- `pnpm --filter=sample2-practical test` exits 0.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm lint:size` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 35m
Estimated: 9m19s
<!-- provenance: row=584e0c02f0a0 -->
