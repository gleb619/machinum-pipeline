# T635 — docs/guiding/samples.md must fall under the md size limit

Status: **Planned**. Docs-only change: no public API change, no package code.

## Keywords

Keywords: docs/guiding/samples.md, lint:size, md size gate, docs split, samples.md index, docs/guiding/samples/

## Goal

The md size gate fails on `main`, so every merge gate fails before it looks at the merge. Split
`docs/guiding/samples.md` (303 lines) into a short index page plus focused pages in a same-named
directory, the way `docs/guiding/lifecycle.md` already does. The index keeps the sample table and
the section list; the prose moves into the directory.

## Verified facts

- `pnpm lint:size` on `main` prints `docs/guiding/samples.md: 303 lines (error, limit 300)` and
  exits 1. The md limit is warn >150, error >300 (`scripts/lint-file-size.ts`).
- The overflow came from T554's own merge (`06f4cddd`): `docs/guiding/samples.md | 3 +`. The
  file was 300 lines before it.
- The guardrail list of `scripts/merge-worktree.sh` (line 177) runs `pnpm lint:size`, so both
  blocked rows (T553, T617) failed on `GUARDRAIL_FAIL: pnpm lint:size` before their own code
  was judged.
- The repo convention is written down in `docs/README.md`: "Oversized docs are split into a short
  index page plus focused pages in a same-named directory (e.g. steering/tools.md →
  steering/tools/)". `docs/guiding/lifecycle.md` + `docs/guiding/lifecycle/{phases,events,shutdown}.md`
  is the same pattern in `guiding/`.
- A file and a directory of the same name coexist in this repo (`docs/steering/core.md` +
  `docs/steering/core/`), so `docs/guiding/samples.md` + `docs/guiding/samples/` is legal.
- Nothing links to a fragment of `samples.md` (`grep -rn "samples.md#"` returns nothing), so
  moving prose out breaks no anchor. Incoming links name the file only: `README.md:75`,
  `docs/roadmap.md:51`, `docs/steering/filters/ft-index.md:48`,
  `docs/guiding/adding-a-sample.md:4,8,62`, `docs/guiding/uc.md:11,14,58,89`. All keep working
  while the file stays at its path.
- `docs/guiding/adding-a-sample.md:62` tells sample authors to "add a row to
  [samples.md](samples.md)", so the sample table must stay in the index page.
- Relative links inside the moved prose break when the prose moves one level deeper:
  `search-index.md`, `scored-experiment.md`, `adding-a-sample.md` need `../`;
  `../change-workflow.md` needs `../../`; `../../packages/tools/` needs `../../../`.
- The size gate scans `docs/guiding/**`, so every new page must stay under 300 lines and under
  150 lines to avoid a new warning.

## Steps

- [ ] Create `docs/guiding/samples/` and move the prose sections verbatim into it:
      `book-flow.md` (the `sample2-practical book flow` section with its phase table, stage
      table, body-flow and glossary prose), `environment.md` (`Slot git binding`,
      `Free-models-only budget`, `LLM backend`), `tutorial-pipes.md` (`Tutorial pipe map`),
      `running.md` (`Running a sample`, `Comparing two runs`, `Preference pairs for training`,
      `Running manually`). Keep the section order of the original file.
- [ ] Rewrite `docs/guiding/samples.md` as the index page: the intro sentence, the sample table
      with the `sample1-tutorial` / `sample2-practical` rows, the `sample2-practical` glue note,
      the `adding-a-sample.md` pointer, and a `## Sections` list in the style of
      `docs/guiding/lifecycle.md`.
- [ ] Fix every relative link that the move broke: `search-index.md` and `scored-experiment.md`
      and `adding-a-sample.md` become `../<name>`, `../change-workflow.md` becomes
      `../../change-workflow.md`, `../../packages/tools/` becomes `../../../packages/tools/`.
- [ ] Check the moved pages for their own fragment links and keep them resolvable; markdownlint
      MD051 must pass.
- [ ] Run the gates: `pnpm lint:size` (md must print 0 errors), `pnpm lint:md`,
      `pnpm exec biome ci .`, `pnpm typecheck`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Trim three lines out of the prose | The file stays 300 lines away from the limit; the next doc edit turns `main` red again. The repo convention is a split. |
| Raise the md error limit above 300 | The gate is the mechanism that caught this; loosening it hides the next overflow too. |
| Revert T554's three added lines | The merge gate forbids reverting, and the text documents real behaviour (`--only 5` renumbers the selected chapters). |
| Move the prose into `docs/steering/` | These are human-facing guides; `guiding/` is the human set per `docs/README.md`. |

## Done when

- `pnpm lint:size` exits 0 and prints no md error.
- `pnpm lint:md` exits 0 (markdownlint plus the mermaid render check).
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `docs/guiding/samples.md` exists, stays under 150 lines, and still holds the sample table.
- Every page under `docs/guiding/samples/` is under 150 lines.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m33s
<!-- provenance: row=63f5821651e2 -->
