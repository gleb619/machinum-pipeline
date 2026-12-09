# T337 — Simplify tutorial samples: rely on md:// numbering instead of mdOutputEmitter

## Keywords

Keywords: packages/waypoint/src/md.ts, packages/tools/src/core/md-outputs.ts, samples/sample1-tutorial/pipelines/pipe03-tools-multitool.ts, pipe05-chunks-ladder.ts, pipe07-normalize-analyze.ts, mdOutputEmitter, chapterNum, md:// target

## Goal

sample1 pipe03/pipe05/pipe07 still append `mdOutputEmitter({ name, filename: (meta) =>
chapter${meta.chapterNum ?? 0}.md })` before `.to('md://…')`; the `md://` dir target should number files
itself so the samples drop the emitter noise. Deliver: the `md://` target derives the output filename from
the item's chapter meta (`chapter<N>.md` from `chapterNum`, falling back to a stable index) when no
`mdOutputs` intent names one, keeping explicit intents authoritative over the default. Then simplify the
three sample1 pipes to plain `.to('md://…')`. `mdOutputEmitter` stays exported for custom names
(`schema-doc.ts`, tests, sample2 keep working unchanged).

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Add default numbering to the `md://` target in `packages/waypoint/src/md.ts`: when an exchange
      carries no `mdOutputs` intent, compute `chapter<N>.md` from chapter meta (`chapterNum`, else the
      write index); explicit intents keep priority. Update `docs/SKILL.md` if the `md://` behavior is
      documented there, bump `skill-version` + date, and run `pnpm --filter=@mt/cli gen:skill`.
- [ ] Simplify `samples/sample1-tutorial/pipelines/pipe03-tools-multitool.ts`,
      `pipe05-chunks-ladder.ts`, `pipe07-normalize-analyze.ts`: drop the `mdOutputEmitter` steps for the
      default-numbered targets, keep any custom-name usage.
- [ ] Tests: waypoint test asserting an intent-less run writes `chapter1.md`, `chapter2.md`, … in order,
      and that an explicit intent still overrides the default; green via
      `pnpm vitest:heavy packages/waypoint <touched test file>`.
- [ ] Run sample1 IT (`pnpm test --filter` the sample or the affected IT) to confirm pipes still produce
      the same `chapters/` layout.

## Done when

- `pnpm vitest:heavy <touched test files>` exits 0 with the numbering + override assertions.
- Sample1 affected IT passes and the written tree matches the previous filenames.
- `pnpm exec biome ci packages/waypoint samples/sample1-tutorial && pnpm typecheck` exits 0; `docs/SKILL.md`
  updated if the `md://` contract changed (skill drift test green).

<!-- provenance: row=f63dc26943bb -->
