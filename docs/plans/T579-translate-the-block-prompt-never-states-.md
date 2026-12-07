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

- [x] Fix the baseline from the committed capture: the block asked for the ids `1,2,3,4`, the model
  emitted `1,2,3,4,5,5`, and the check threw "id 5 outside 1..4 (5 entries for 4 lines)". The verbatim
  reply is in the `## Result` section of `docs/plans/T578-translate-capture-block-id-set-retry.md`.
- [x] Name the count in the xml output contract: `packages/tools/prompts/translate.output.xml.md` gets
  a sentence naming the number of lines and the id range of the request, rendered from two new vars
  `{{lineCount}}` and `{{idRange}}`. Keep it in the output contract; `llm.format.xml` stays shared with
  the other families.
- [x] Fill the vars: `packages/tools/src/normalization/translation-prompt.ts` — `translateTemplateVars`
  returns `lineCount` (the number of lines of the unit text, the same split `wrapPromptInput` turns into
  the ids) and `idRange` (`1..<lineCount>`). The block path joins the block lines with `\n`
  (`packages/tools/src/normalization/translation-stage/lines.ts`), so a four-line block renders `4` and
  `1..4`. Register both names in `TRANSLATE_TEMPLATE_VARS`, which feeds `TRANSLATE_ALLOWED_TEMPLATE_VARS`
  (the prompt linter flags every other `{{var}}`).
- [x] Add the unit test: `packages/tools/tests/translation-prompt.test.ts` — the rendered xml prompt of a
  four-line unit names the count and the id range, a two-line unit names its own, and the plain-mode
  prompt is unchanged. `pnpm --filter=@mt/tools exec vitest run tests/translation-prompt.test.ts
  tests/prompt-linter.test.ts` is green.
- [x] Regenerate the compiled prompts and gate the branch: `pnpm --filter=@mt/tools gen:prompts` writes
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

## Result

The count sentence removed the phantom id. Five chapter-13 replays on the branch carried no id
outside `1..4`. One replay still failed, on another defect: a repeated id.

### Run

| item | value |
|---|---|
| command | `pnpm run book -- --label t579c13a<N> --stages chapters --only 13`, N = 1..5 |
| branch | `feat/t579`, commit `3d435b8b` |
| worktree | `../machinum-pipeline-t579` |
| sample | `samples/sample2-practical` (the worktree copy; the main checkout stays untouched) |
| lane | box ollama `http://borispc3.ai:7869/v1`, `igorls/gemma-4-12B-it-heretic-GGUF:latest` |
| block | `MT_TRANSLATE_BLOCK_LINES=4`; chapter 13 holds 16 lines, so 4 blocks per chapter |
| debug dump | `/tmp/mt-translate-debug/13/`, the failing attempt copied to `/tmp/t579-replay/attempt4/` |

| attempt | run id | `skip:block-id-set` | ids outside `1..4` | calls | fallbackLines |
|---|---|---|---|---|---|
| 1 | `4d37e9a9-20261207-green-ngco` | 0 | 0 | 4 | 0 |
| 2 | `4d37e9a9-20261207-violet-vf0h` | 0 | 0 | 4 | 0 |
| 3 | `4d37e9a9-20261207-blue-7nux` | 0 | 0 | 4 | 0 |
| 4 | `4d37e9a9-20261207-red-y7xg` | 1 | 0 | 8 | 4 |
| 5 | `4d37e9a9-20261207-lime-thjw` | 0 | 0 | 4 | 0 |

An id outside `1..4` always throws (`packages/tools/src/normalization/translation-reply.ts:141`).
A replay with zero rejections therefore carried zero out-of-range ids as well.

### The prompt

`packages/tools/prompts/translate.output.xml.md` now names the count and the range of the request.

```text
This request has {{lineCount}} input line(s), with ids {{idRange}}. Return exactly one <result> block for each id in
{{idRange}}, and never emit an id outside {{idRange}}.
```

`translateTemplateVars` fills `lineCount` with `input.text.split('\n').length` and `idRange` with
`1..<lineCount>`. The plain mode prompt and the `translate.system` prompt stay byte-identical.

### The one failure

Attempt 4 returned five entries for four lines and repeated the last id.

```xml
<result><id>4</id><translated>Она была напугана и ехала медленно, думая про себя: он пришел, потому что она была там, и он знал, что сказал его отец, и он боялся старика в кресле. Вот за что стоило держаться.</translated></result>
<result><id>4</id><translated>Она была напугана и ехала медленно, и она думала: он пришел, потому что она была там, и он знал, что сказал его отец, и он боялся старика в кресле. Вот за что стоило держаться.</translated></result>
```

```text
block reply id set error: duplicate id 4 (5 entries for 4 lines)
```

The id stays inside the range, so the count sentence held. The block was dropped and the four lines
were requested one by one. The fallback cost four extra calls and lost no text.

### Verdict

The count sentence wins. The baseline fired twice in three attempts, and every firing carried an id
outside `1..4`. After the change no attempt carried one. The origin echo is not needed: no replay
produced an `<origin>` entry.

The stopping number asked for five consecutive clean replays. The count is four clean and one
failure. The failure is another defect, a repeated id, and board row T581 tracks it.

### Gates

| gate | result |
|---|---|
| `pnpm --filter=@mt/tools exec vitest run tests/translation-prompt.test.ts tests/prompt-linter.test.ts` | green |
| `pnpm exec turbo typecheck --force` (worktree) | green |
| `pnpm --filter=@mt/tools run test:gpu` (worktree, real ollama) | 5/5 passed, rc=0 |
| `pnpm typecheck && bash scripts/wrkflw-guard.sh` (worktree) | GREEN (`validate=ok job:skill-drift=ok actionlint=ok shellcheck=ok hadolint=ok`) |
| `pnpm ci:local` (worktree) | RED on `lint:size:md`: `docs/steering/tools/modification.md` holds 304 lines; main carries the same error, board row T582 |
| `scripts/merge-worktree.sh` (biome, build, typecheck, full test) | green, merged into `main` as `3d435b8b` |

### Lane and config restore

| item | before | after |
|---|---|---|
| `mt.json` sha256 | `3ffd86c2f86929022d36909f8f8547d08a168b7aa268ecb1969ac57ab2e5588f` | same |
| `mt.local.json` sha256 | `8f13ff4d72906e2085a858ad96f256206d31a49810920ebfc48c65e80e5a9fb2` | same |

`docker start vllm-coder` reports `vllm-coder`, and the container reports healthy.
`GET http://borispc3.ai:5013/v1/models` returns 200, and a real completion returns `LANE OK`.
The ollama model was unloaded after every run.

<!-- provenance: row=b6ebd3cc45d5 -->
