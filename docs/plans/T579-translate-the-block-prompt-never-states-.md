# T579 — translate: the block prompt never states how many lines it holds, so the model invents a fifth id

## Keywords

Keywords: translate.output.xml.md, buildTranslationPrompt, translateTemplateVars, TRANSLATE_TEMPLATE_VARS, TRANSLATE_ALLOWED_TEMPLATE_VARS, wrapPromptInput, gen-prompts, translation-prompt.test.ts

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

Fix: the xml output contract states the line count and the id range of the request, so the model
cannot exceed the block. One template sentence plus two template vars (`{{lineCount}}`,
`{{idRange}}`) filled from the unit text.

Scope: the prompt change, the vars and their unit test. The chapter-13 replays and the shared GPU
lane belong to the controller (the loop's REVIEW state): the box is shared, so the agent must not
touch the remote host, the ollama lane, the docker containers or the sample configs.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m52s

## Steps

- [ ] Fix the baseline from the committed capture: the block asked for the ids `1,2,3,4`, the model
  emitted `1,2,3,4,5,5`, and the check threw "id 5 outside 1..4 (5 entries for 4 lines)". The verbatim
  reply is in the `## Result` section of `docs/plans/T578-translate-capture-block-id-set-retry.md`.
- [ ] Name the count in the xml output contract: `packages/tools/prompts/translate.output.xml.md` gets
  a sentence naming the number of lines and the id range of the request, rendered from two new vars
  `{{lineCount}}` and `{{idRange}}`. Keep it in the output contract; `llm.format.xml` stays shared with
  the other families.
- [ ] Fill the vars: `packages/tools/src/normalization/translation-prompt.ts` — `translateTemplateVars`
  returns `lineCount` (the number of lines of the unit text, the same split `wrapPromptInput` turns into
  the ids) and `idRange` (`1..<lineCount>`). The block path joins the block lines with `\n`
  (`packages/tools/src/normalization/translation-stage/lines.ts`), so a four-line block renders `4` and
  `1..4`. Register both names in `TRANSLATE_TEMPLATE_VARS`, which feeds `TRANSLATE_ALLOWED_TEMPLATE_VARS`
  (the prompt linter flags every other `{{var}}`).
- [ ] Add the unit test: `packages/tools/tests/translation-prompt.test.ts` — the rendered xml prompt of a
  four-line unit names the count and the id range, a two-line unit names its own, and the plain-mode
  prompt is unchanged. `pnpm --filter=@mt/tools exec vitest run tests/translation-prompt.test.ts
  tests/prompt-linter.test.ts` is green.
- [ ] Regenerate the compiled prompts and gate the branch: `pnpm --filter=@mt/tools gen:prompts` writes
  the new sentence into `packages/tools/src/generated/prompts.ts` (tracked) — commit that file too.
  `pnpm --filter=@mt/tools typecheck` and `pnpm exec biome ci packages/tools` are green.

## Stopping number

Five consecutive chapter-13 replays with no phantom id and no `skip:block-id-set` line. The
baseline is two firings in three attempts (T577 arm a1, T578 replay attempt 1), so five clean
replays have a 3 % chance under the old prompt. The replays run in the controller's REVIEW state.

## Done when

- The prompt change and its unit test are on the branch, the `@mt/tools` vitest run is green and the
  regenerated `packages/tools/src/generated/prompts.ts` is part of the commit.
- Controller: five replays ran and the count of phantom ids and of `skip:block-id-set` lines is in the
  `## Result` section of this plan.
- Controller: the lane is restored, and the sample's `mt.json` and `mt.local.json` are byte-identical to
  their pre-run `sha256sum`.
- Controller: the verdict names the winner: the count sentence, or the origin echo as the fallback.
<!-- provenance: row=b6ebd3cc45d5 -->
