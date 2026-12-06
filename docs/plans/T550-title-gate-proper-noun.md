# T550 — book chain dies at titles when one proper-noun title fails the 0.30 Cyrillic-share gate

## Keywords

Keywords: titles, cyrillic-ratio, proper-noun, line-parity, batch-title-translator (packages/tools/src/modification/batch-title-translator.ts), packages/tools/src/normalization/translation-stage/title.ts, packages/tools/src/verification/line-parity-linter.ts, book-chain fallback

## Goal

A single title whose Cyrillic share falls below 0.30 must not abort the whole book chain. The
`batch-title-translator` retries the batch three times with the same prompt, gets the same
proper-noun title back, and fails the `titles` stage — `assemble` never runs, so a 9-minute book
run produces no book.

Evidence (2026-12-06, T548 arm, `out/weekend/T548/book.log` in machinum-sft):

- 07:43:08 `chapter=5 title pasted` — `chapters/ru/chapter5.md` already carried
  `# Глава 5: Кестрел-Пойнт`.
- 07:43:09 the titles pipeline re-translated the batch and got `Глава 5: Kestrel Point` back
  (Cyrillic share 0.28 over the line: `Глава 5:` is 8 Cyrillic characters of 28).
- 07:43:14 / 07:43:17 / 07:43:22 three identical retries, 07:43:29
  `LineParityError: line parity check failed at title 5 (1 error(s)): Cyrillic ratio 0.28 below 0.3`,
  `stage=titles failed 26343ms`, `assemble skipped`, run rc 1.

## Steps

- [ ] Reproduce with a two-title stub where one title is a Latin place name; expect the chain to
      fail today (`pnpm -C samples/sample2-practical run book -- --label t550-repro --only 5`, or a
      unit test on `createBatchTitleTranslator` with a scripted backend).
- [ ] Add a per-title fallback: when the RU doc already holds a pasted title that passes the gate,
      keep it instead of re-translating, or drop only the failing title from the batch and keep the
      rest. Names stay Cyrillic-transliterated; the gate keeps its 0.30 floor for new output.
- [ ] Regression test: a proper-noun title passes the chain and `assemble` writes `book.md`.
- [ ] Prove on a real book: full 21-chapter run reaches `assemble` with `titles` ok.

## Done when

- `pnpm -C samples/sample2-practical run book -- --label <L>` reaches `assemble` ok on the sample
  book, `runs/<L>/timings.json` lists 14 stages with no `failed` status.
- The new test fails on the unfixed code and passes on the fix.
- `pnpm run lint:parity` stays 21/21.

## Time

Planned: 1h30m
Estimated: 1h30m
