# T563 — translate: per-call glossary block sits before the chapter-constant slots, so APC cannot reuse the stable prefix

## Keywords

prompts/translate.system.md, glossaryBlock, summaryBlock, entityBlock, vocabBlock, priorTermsBlock, termsBlock, buildTranslationPrompt, translateTermsInstruction, buildHandBuiltSystemPrompt, dropEmptyTermsSlot, TRANSLATE_SLOTS, translation-stage/slots.ts, context-slots.ts, generated/prompts.ts, gen:prompts, APC, prefix caching, samples/sample2-practical, scripts/prefix-reuse.ts, MT_TRANSLATE_BLOCK_LINES, MT_TRANSLATE_SLOTS

## Goal

Move the per-call glossary block after the chapter-constant slots in `translate.system`.

`packages/tools/prompts/translate.system.md:28` puts `{{glossaryBlock}}` first. `buildTranslationPrompt` builds that block from `usedTermIds(input.text, glossary)` (`translation-prompt.ts:316`), so the block changes on every unit. The summary, entity, vocabulary and prior-terms blocks are loaded once per chapter and cached (`slotCache`, `tool.ts:123-158`; `DEFAULT_CONTEXT_SLOTS`, `context-slots.ts:40`).

APC reuses only the longest identical prefix. A differing glossary at the start discards every token after it.

Measured on 2026-12-06 on sample chapter 3, four block-4 calls:

- glossary block: 101/66/40/95 tokens;
- system prompts: 1161/1126/1100/1155 tokens;
- common prefix: 311 tokens, so about 850 tokens after the glossary are recomputed on each call.

Moving the glossary last gives a stable prefix of about 841 tokens. About 306 tokens remain after it: the glossary plus the `llm.format.xml` and `translate.output.xml` blocks that `composePromptBlocks` appends. This change recovers the slot constants only. It adds no public API.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 22m30s

## Steps

- [ ] Add `samples/sample2-practical/scripts/prefix-reuse.ts`. It builds four 4-line block prompts per chapter from `chapters/`, prints `stablePrefixTokens`, `systemTokens` and `ratio`, and exits 1 below `--min-prefix 800`.
- [ ] Run `pnpm -C samples/sample2-practical exec tsx scripts/prefix-reuse.ts 3 7 18 --min-prefix 800`. Run the sample preparation stages first if `chapters/prepared` or `chapters/schema` is absent. Record the baseline: exit 1, about 296-311 stable tokens, ratio about 0.27.
- [ ] Move `{{glossaryBlock}}` in `packages/tools/prompts/translate.system.md` after `{{summaryBlock}}`. Keep `{{termsBlock}}` directly before `{{summaryBlock}}`, so `dropEmptyTermsSlot` keeps its assumption.
- [ ] Change "the glossary above" to "the glossary below" at `translation-prompt.ts:234` and `translation-prompt.ts:435`. The sentence stays the same length.
- [ ] Apply the same order in `buildHandBuiltSystemPrompt` (`translation-prompt.ts:379`): entities, vocabulary, prior terms, terms rule, summary, glossary.
- [ ] Run `pnpm --filter=@mt/tools gen:prompts` to regenerate `packages/tools/src/generated/prompts.ts`.
- [ ] Update `packages/tools/tests/translation-prompt-slots.test.ts`. Assert entity, vocab, prior terms, terms and summary before the glossary, in both the template and the fallback.
- [ ] Update the two 1758-char sha256 snapshots in `packages/tools/tests/translation-prompt.test.ts`. The length stays 1758; recompute the hashes.
- [ ] Update the `TRANSLATE_SLOTS` comment in `packages/tools/src/normalization/translation-stage/slots.ts` to name the template as the prompt order. Do not reorder the exported array.
- [ ] Run `pnpm build:heavy`. Then rerun the measurement script. Expect exit 0 and at least 800 stable tokens with ratio at least 0.70 on chapters 3, 7 and 18.
- [ ] Run `pnpm vitest:heavy packages/tools/tests/translation-prompt-slots.test.ts packages/tools/tests/translation-prompt.test.ts`, then `pnpm typecheck` and `pnpm lint`.

## Done when

- `pnpm -C samples/sample2-practical exec tsx scripts/prefix-reuse.ts 3 7 18 --min-prefix 800` exits 0. Each chapter prints `stablePrefixTokens >= 800` and `ratio >= 0.70`; the baseline was 296-311 tokens and 0.27.
- `pnpm vitest:heavy packages/tools/tests/translation-prompt-slots.test.ts` passes. The order test fails against the old template.
- `pnpm vitest:heavy packages/tools/tests/translation-prompt.test.ts` passes.
- `pnpm typecheck` and `pnpm lint` pass.
- `git diff --stat` shows only the template, the generated prompts, `translation-prompt.ts`, the slot comment, the two test files and the sample script.

## Result — end-to-end A/B on the box (2026-12-07, graded 08:28)

Two full book runs, `samples/sample2-practical/runs/t563a` (control, git `e1bbbb9c`, pre-T563) and
`runs/t563b` (T563, git `4aef4f10`), same knobs: `gemma-4-12B-it` on `gemma-vllm`, block 4, conc 12,
`MT_LLM_CACHE=false`. Inputs are byte-identical (`md5sum` of all 21 `normalized/chapter*.md`).

| arm | chapters stage | calls | fallbackLines | retries |
| --- | --- | --- | --- | --- |
| A control | 161.93 s | 85 | 1 (ch18) | 0 |
| B T563 | 176.81 s | 91 | 4 (ch13) | 2 |

Stage wall **+9.2 %**, calls **+7.1 %**: the delta is work, not prompt order. B's ch13 ran
`calls=10 fallbackLines=4 retries=2` (a `retry:partial` storm), ch18 `calls=5 retries=1`.

At equal work (19 chapters with `calls=4` and `fallbackLines=0` in both arms) B is faster in 18 of
19: median **-2.53 s** (-9.1 %), mean -2.12 s, one outlier (ch20, +13.0 s, queue contention).

Quality gates, both arms: `audit_translation.py --src normalized --dst ru` -> parity 0 failures,
metadata 0, foreign 0, 21 trailing-newline `empty line` flags (the known artefact); every
per-chapter length ratio inside 0.95-1.06; ch12 fog sentence present; ch18 Emeka present
(5/7 and 6/7 source mentions).

Verdict: the pre-registered stopping number (stage wall >= 5 % down) is **not met**. The reorder
does cut per-chapter wall at equal calls, but the stage is dominated by retry-call variance, so
adoption is not claimed on one pair. Repeat with retry-free arms: row T569.

## Result

Repeated 2026-12-07 on four arms (`T569`, `docs/plans/T569-t563-prefix-repeat.md`): the reorder
gives no measurable chapters-stage win on the box ollama lane (gemma-4-12B-it-heretic Q4, block 4,
cache off). Subset median -0.93 % (n=14) and -0.39 % (n=15), pooled -0.62 % (n=12); the
pre-registered -5 % gate misses in every cut. Per call 1.7-3.6 % faster in the same direction.
Quality unchanged: parity 21/21, 0 leaks, 0 foreign in all four arms.

Code stays, claim withdrawn. The offline stable-prefix ratio 0.802-0.805 is real, so this is a free
ordering change, not a proven speed-up; no revert was committed. Reopen when the chapters stage
runs on an engine whose prefix cache drives wall time - numeric trigger: per-call prompt-eval share
>= 20 % over one 21-chapter run.
<!-- provenance: row=910f32307740 -->

