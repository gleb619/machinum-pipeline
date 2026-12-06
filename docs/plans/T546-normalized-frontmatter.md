# T546 — quality-signals writes frontmatter into chapters/normalized, every --only audit then reports phantom parity failures

## Keywords

Keywords: quality-signals, write-chapter-quality-frontmatter (packages/tools/src/verification/chapter-quality.ts:544), chapters/normalized, samples/sample2-practical/pipelines/01-normalization.ts:74, samples/sample2-practical/pipelines/03-preparation.ts:87, parity audit

## Goal

The `quality` pipeline (`01-normalization.ts:74`) writes a `quality:` frontmatter block into every `chapters/normalized/*.md`. A downstream parity audit compares those files against the source text and reports phantom failures on every fresh book run (21/21 chapters, src 48 lines vs 34 in the baseline). `chapters/normalized/` must stay a byte-stable copy of the renumbered source chapters.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 45m

## Steps

- [ ] Add a deterministic test in `samples/sample2-practical/tests/phases.test.ts`: run the `quality` pipeline over two temp chapters and assert the normalized files are byte-identical before and after. It fails today.
- [ ] Stop the write into `chapters/normalized/`: persist the quality row as a sidecar artefact under `@schema` (or only in `chapters/prepared/`), and keep `writeChapterQualityFrontmatter` for the prepared copy.
- [ ] Update phase 03 and every consumer that reads the `quality:` block from normalized chapters.
- [ ] Run `pnpm --filter=sample2-practical test`.

## Done when

- `pnpm --filter=sample2-practical exec vitest run tests/phases.test.ts tests/run-book.test.ts` passes.
- After a fresh book run, `grep -l '^quality:' samples/sample2-practical/chapters/normalized/*.md` prints nothing.
<!-- provenance: row=9caf639ddc4b -->
