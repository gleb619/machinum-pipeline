# T558 — translate: priorTerms block adds 456 tok/call (56 % of prompt), chapters stage is prefill-bound

## Keywords

translation-prompt.ts, context-slots.ts, glossary-index.ts, renderPriorTerms, priorTerms, prefix caching, chapters stage, MT_TRANSLATE_SLOTS, prefill

## Goal

Cut the chapters stage by removing prompt tokens the model does not need, measured same-session.

Reconstructed on merged main `a8f698d8` over 21 chapters, 84 block-4 calls (`probe.mjs` in
`machinum-sft/out/weekend/T556/`):

- prompt with slots: 1 273 tok/call; bare: 816 tok/call.
- priorTerms: +456 tok/call (1 023 chars, slot cap 256 tok), present on chapters 2-21.
- glossary: +71 tok/call (+5.8 %), with 0 locked terms — T556 falsified.
- `<term id>` tags: 563 occurrences book-wide, same in both variants.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 2h
Estimated: 30m

## Steps

- [ ] Baseline: 21 chapters, merged main, record per-chapter median and prompt tok/call.
- [ ] Arm A: `MT_TRANSLATE_SLOTS` without `priorTerms`, same window, same engine flags.
- [ ] Arm B: priorTerms rendered once per chapter and kept byte-stable, so the prefix cache hits it.
- [ ] Quality on every arm: `pnpm run lint:parity` 21/21, audit 0 leak / 0 foreign, ratios 0.95-1.06,
      chapter 12 fog and chapter 18 Emeka sentences present.

## Done when

- One arm is >= 5 % faster than the baseline on the chapters stage in the same session, with
  quality green, and the prompt tok/call number from `book.log` or the engine log backs the claim.
- Otherwise the block stays and the result is recorded with the measured delta.
