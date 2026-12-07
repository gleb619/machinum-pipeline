# T579 — translate: the block prompt never states how many lines it holds, so the model invents a fifth id

## Keywords

Keywords: translate.output.xml.md, buildTranslationPrompt, composePromptBlocks, wrapPromptInput, blockReplyEntries, assertCompleteBlockIdSet, samples/sample2-practical, chapter13

## Goal

T578 captured the reply that trips `retry=skip:block-id-set`. The model returned six `<result>`
openers for a four-line block: the ids `1,2,3,4` correct, then a phantom id `5` twice, once
echoing a made-up `<origin>` ("The truth was, he was afraid of the truth.", a line that is in
neither the block nor the chapter) and once with its translation. The check threw "id 5 outside
1..4 (5 entries for 4 lines)", so the whole block was discarded and four per-line fallback
requests paid for it.

Hypothesis: the xml block request never says how many lines it holds. The prompt says "one output
block per input line" and "never alter the `<id>` values", but it names no count and no id range,
so the model continues past the block end and invents a fifth id.

Fix under test: the xml output contract states the line count and the id range of the request, so
the model cannot exceed the block. The change is one template sentence plus one template var
(`{{lineCount}}`, `{{idRange}}`) filled from the block text.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m48s

## Steps

- [ ] Read the captured reply again and fix the baseline: the block asked for the ids `1,2,3,4`;
  the model emitted `1,2,3,4,5,5`; the check threw "id 5 outside 1..4 (5 entries for 4 lines)".
  The reply is in `/tmp/t578-capture/attempt1/debug/011-block-reply.txt` and in the result section
  of `docs/plans/T578-translate-capture-block-id-set-retry.md`.
- [ ] Add the count to the xml request. `packages/tools/prompts/translate.output.xml.md` gets a
  sentence naming the number of lines and the id range, rendered from two new template vars.
  `packages/tools/src/core/prompt-blocks.ts` (`composePromptBlocks`) fills them from the wrapped
  unit: the line count of the text and the id range `1..N`.
- [ ] Register the vars so the prompt linter passes:
  `TRANSLATE_ALLOWED_TEMPLATE_VARS` in `packages/tools/src/normalization/translation-prompt.ts`
  lists the accepted `{{var}}` names, and `packages/tools/src/verification/prompt-linter.ts`
  checks every bundled template against that list. Add a unit test that asserts the rendered xml
  user prompt names the count and the id range.
- [ ] Replay chapter 13 with the new prompt, cache off, block 4, debug dump on:
  `MT_TRANSLATE_DEBUG=1 MT_LLM_CACHE=false MT_TRANSLATE_BLOCK_LINES=4
  MT_LLM_MODEL=igorls/gemma-4-12B-it-heretic-GGUF:latest MT_LLM_REASONING_EFFORT=none
  pnpm run book -- --label t579c13 --stages chapters --only 13` in `samples/sample2-practical`,
  with the lane switch of T578 (`ssh boris@borispc3.ai 'docker stop vllm-coder'`, warm the ollama
  model, restore the container and both config files afterwards). Count the phantom ids in
  `/tmp/mt-translate-debug/13/` and the `skip:block-id-set` lines in the run log.
- [ ] Report the outcome: the count of replays, the count of phantom ids, and the verdict. If the
  count sentence does not stop the phantom ids, name the fallback that the evidence supports:
  make the reply echo its origin per entry, so the parser can align by origin instead of by id
  (`blockReplyEntries` in `packages/tools/src/normalization/translation-reply.ts`).

## Stopping number

Five consecutive chapter-13 replays with no phantom id and no `skip:block-id-set` line. The
baseline is two firings in three attempts (T577 arm a1, T578 replay attempt 1), so five clean
replays have a 3 % chance under the old prompt.

## Done when

- The prompt change and its unit test are on `main`, and `pnpm --filter=@mt/tools exec vitest run`
  is green.
- Five replays ran, and the count of phantom ids and of `skip:block-id-set` lines is in the result
  section of this plan.
- The lane is restored, and the sample's `mt.json` and `mt.local.json` are byte-identical to their
  pre-run `sha256sum`.
- The verdict names the winner: the count sentence, or the origin echo as the fallback.
<!-- provenance: row=b6ebd3cc45d5 -->
