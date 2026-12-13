# T632 — split three files under the 600-line ts size limit

Status: **Planned**. Move code, never behaviour; no public API change.

## Keywords

Keywords: lint:size,lint-file-size.ts,chapter-translator.ts,title-translator.ts,paragraph-translator.ts,translator-common.ts,engine/runner/state.ts,engine/runner/cursors.ts,core/src/index.ts,core/src/exports/types.ts,file size gate,600 line limit

## Goal

`pnpm lint` must be green on `main`. Three TypeScript files sit above the gate's error limit
(600 lines), so `lint:size:ts` exits 1 and `main` stays red. Split each file so every one is
under the limit, without changing behaviour or any public export.

## Verified facts

- The gate is `scripts/lint-file-size.ts --kind ts`: warn above 300 lines, error above 600
  (`pnpm lint:size:ts`). Current red on `main` (`4adf859f`):
  - `packages/tools/src/modification/chapter-translator.ts` — 607 lines. Grew from 594 in the
    T491 merge (`6adfdd7e`), so this error is new.
  - `packages/core/src/engine/runner/state.ts` — 642 lines. Over the limit before T471/T491
    (`662053fb` already had 642), tracked by board row T621.
  - `packages/core/src/index.ts` — 608 lines. 607 lines before T361 (`cae171be^`), so it was
    already over the limit, tracked by T621.
- `packages/core/src/index.ts` is a pure re-export barrel: `export { … } from './x.js'` blocks and
  three comment lines, no runtime code. The only way to shrink it is to move whole re-export
  lists into a sub-barrel.
- `packages/core/src/index.ts` is the public surface of `@mt/core`. The same names must stay
  exported from the same entry point; only the file that holds a re-export list may move.
- `packages/core/src/engine/runner/state.ts` exports one class, `RunnerState` (line 55). The
  cursor-clamping pair `clampCursorsToCommitted` (line 260) and `committedSourceItems` (line 292)
  are both `private`, so only this file uses them.
- `packages/tools/src/modification/chapter-translator.ts` holds two tools: the title translator
  (lines 126–329) and the paragraph translator (lines 335–607), plus shared helpers (lines
  58–124) that both halves use (`translateVia`, `toTranslateInput`, `processTranslateSlot`,
  `splitParagraphs`, `mapState`).
- `@mt/tools` is private with a single `.` export; the package's public surface is
  `packages/tools/src/exports/modification.ts`, which lists names explicitly. Module-level exports
  inside `packages/tools/src/modification/*` are not public API.
- Importers of `chapter-translator.js` inside `@mt/tools`: `src/stubs/index.ts`,
  `src/stubs/title-slot.ts`, `src/stubs/paragraph-slot.ts`, `src/modification/book-outputs.ts`,
  `src/exports/modification.ts`, and the tests `src/modification/staged-metrics.test.ts`,
  `tests/chunk-modes.test.ts`, `tests/translate-slots.test.ts`, `tests/llm-install.test.ts`.

## Steps

- [ ] Split `packages/tools/src/modification/chapter-translator.ts` into three modules and delete
  it:
  - `packages/tools/src/modification/translator-common.ts` — the shared helpers (`translateVia`,
    `toTranslateInput`, `processTranslateSlot`, `splitParagraphs`, `mapState`) with the imports
    they need.
  - `packages/tools/src/modification/title-translator.ts` — the title translator: its input/output
    types, `titleExtract`, `titleTranslateSlot`, the assemble stages, `createTitleTranslator`,
    `titleTranslator`.
  - `packages/tools/src/modification/paragraph-translator.ts` — the paragraph translator: its
    input/output types, `paragraphSplit`, the translate and assemble stages,
    `createParagraphTranslator`, `paragraphTranslator`.
  Update every importer listed in the verified facts. `packages/tools/src/exports/modification.ts`
  keeps the same name list, now sourced from the two new modules.
- [ ] Move the cursor clamping out of `packages/core/src/engine/runner/state.ts` into a new
  `packages/core/src/engine/runner/cursors.ts`: `clampCursorsToCommitted` and
  `committedSourceItems` become module functions, and `state.ts` calls them with the runner's
  `openTargets`, `stepRunContext`, `eventsFacade` and logger. Both functions are `private`
  today, so no subclass needs them.
- [ ] Shrink `packages/core/src/index.ts`: move the `export type { … } from './types.js'` list
  (lines 130–261) into a new `packages/core/src/exports/types.ts` and re-export it from the
  barrel with `export * from './exports/types.js'`. The exported name set of `@mt/core` must not
  change. If `export *` is rejected by the linter, list the names explicitly in both files.
- [ ] Prove the public surface is unchanged: before touching the barrel, dump the export names of
  `packages/core/src/index.ts` with the TypeScript compiler API and save the list; after the
  change, dump it again and diff the two lists. The diff must be empty. Example script (run with
  `node -e`, TypeScript is a workspace dependency):

  ```js
  const ts = require('typescript')
  const file = 'packages/core/src/index.ts'
  const program = ts.createProgram([file], { noEmit: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, strict: true })
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(file)
  const symbol = checker.getSymbolAtLocation(source)
  console.log(checker.getExportsOfModule(symbol).map((s) => s.getName()).sort().join('\n'))
  ```

- [ ] Run the gates: `pnpm exec biome ci .`, `pnpm typecheck`,
  `pnpm exec tsx scripts/lint-file-size.ts --kind ts` (must print `0 error(s)`), and
  `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Raise the gate limit above 600 | Hides the growth instead of fixing it; the limit exists to keep single files readable. |
| Put the moved code back as comments | The gate counts lines; the code has to move into a real module. |
| Drop the public type list from `index.ts` | Changes the public API of `@mt/core`. |
| Keep `chapter-translator.ts` and only move the paragraph half into it | The file name would then describe only the title translator; the names must say what the file holds. |

## Done when

- `pnpm exec tsx scripts/lint-file-size.ts --kind ts` prints `0 error(s)` and exits 0.
- `pnpm lint:size` exits 0.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.
- The two export-name dumps of `packages/core/src/index.ts` are identical (empty diff), and the
  command that produced them is named in the report.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s
<!-- provenance: row=08193ee425d9 -->
