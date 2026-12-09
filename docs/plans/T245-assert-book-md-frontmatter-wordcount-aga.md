# T245 — Assert book.md frontmatter wordCount against the assembled chapters

## Keywords

Keywords: samples/sample2-practical/pipelines/04-translation.ts, packages/tools/src/modification/book-compiler.ts, packages/tools/src/normalization/word-counter.ts, chapters/book/book.md

## Goal

book.md declares wordCount 14712 with nothing verifying it; compute from the assembled chapters and fail on drift.

Concretely: the sample2 assemble step (`samples/sample2-practical/pipelines/04-translation.ts`, "Assemble:
numeric chapter order + frontmatter/TOC → `chapters/book/book.md`") writes a `wordCount` frontmatter value
with no verification, so it silently drifts from the real chapter content. Deliver: the assembler computes
the word count from the chapters it is assembling (reuse `@mt/tools` `word-counter.ts` so counting rules are
shared, not re-implemented in the sample), writes the computed value, and a check (in the same assemble step
or a sample test over an assembled book) re-computes from the written book.md chapters and fails loudly on
drift. Keep the change in the owning packages where the logic is reusable (`book-compiler.ts` if the
assembly lives there) and only thin glue in the sample.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Locate where `wordCount` is produced for book.md frontmatter (sample2 assemble step and/or
      `packages/tools/src/modification/book-compiler.ts`); switch it to compute from the assembled chapter
      content using `@mt/tools` `word-counter.ts`.
- [ ] Add the drift assertion: re-compute the word count from the written book.md (or the chapter inputs)
      and throw a clear error naming expected vs actual when they differ.
- [ ] Tests: deterministic test that an assembled book's frontmatter `wordCount` equals the computed count,
      and that a tampered value fails the assertion; green via `pnpm vitest:heavy <touched test files>`.
- [ ] Regenerate a sample2 book (`pnpm run book` in the sample, or the assemble pipeline) and confirm the
      frontmatter matches the chapters.

## Done when

- `pnpm vitest:heavy <touched test files>` exits 0 with the equality + drift-failure assertions.
- `pnpm exec biome ci packages/tools samples/sample2-practical && pnpm typecheck` exits 0.
- Assembling a book writes a `wordCount` that a fresh recount of the chapters confirms exactly.

<!-- provenance: row=e7a7750d13ef layout=347ba342e2da -->
