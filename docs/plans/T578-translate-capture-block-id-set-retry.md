# T578 — translate: capture the `retry=skip:block-id-set` reply that rejects a whole block

## Keywords

blockCandidates, extractXmlResultEntries, retry:skip:block-id-set, fallbackLines,
MT_TRANSLATE_PROMPT_LOG, MT_TRANSLATE_BLOCK_LINES, samples/sample2-practical, chapter13

## Goal

T577 ran the 21-chapter book twice on the same tree (`0ec144a0`, block 4, cache off,
`igorls/gemma-4-12B-it-heretic-GGUF:latest`). Attempt 1 logged one
`chapter=13 retry=skip:block-id-set` and spent `calls=8 fallbackLines=4` on that chapter; attempt 2
logged none. The whole-block rejection costs four per-line fallback requests, so the chapter's cost
doubles whenever it fires. Nobody has seen the reply that triggers it.

Question: what does the model emit for ch13's block that makes the id-set check reject the block?

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 25m

## Steps

- [ ] Take the cards: `ssh boris@borispc3.ai 'docker stop vllm-coder'`, then confirm the ollama lane
  answers (`curl -s http://borispc3.ai:7869/v1/models`) and `docker exec ollama ollama ps` shows the
  gemma tag at ~100 % GPU after one warm request. Check `pgrep -fa 'pipelines/(chapters|translate-chapters)'`
  is empty first.
- [ ] Replay chapter 13 alone, block 4, cache off, debug dump on:
  `MT_TRANSLATE_DEBUG=1 MT_LLM_CACHE=false MT_TRANSLATE_BLOCK_LINES=4
  MT_LLM_MODEL=igorls/gemma-4-12B-it-heretic-GGUF:latest MT_LLM_REASONING_EFFORT=none
  pnpm run book -- --label t578c13 --stages chapters --only 13` in `samples/sample2-practical`.
  `run-book` canonicalizes `--only 13` into `MT_ONLY_CHAPTERS=13`; the debug dump lands in
  `/tmp/mt-translate-debug/13/` as the block prompt, the raw reply and the parsed candidates.
  There is no `MT_TRANSLATE_PROMPT_LOG` knob in the translate stage.
  Repeat up to 4 times; the retry fired on 1 of 2 full-book attempts, so one replay proves nothing.
- [ ] For every replay that logs `retry=skip:block-id-set`, save the offending reply verbatim from
  the debug dump under `/tmp/mt-translate-debug/13/` and print the `<id>` sequence the model
  emitted beside the ids the block requested.
- [ ] Classify the failure from that reply: repeated id, omitted id, merged entry, or an entry that
  carries a newline. Name which.
- [ ] `ssh boris@borispc3.ai 'docker start vllm-coder'`; then `/v1/models` 200, one real completion
  with `-H 'Content-Type: application/json'`, `nvidia-smi` at 13.7 GiB per card, and the sample's
  `mt.json` / `mt.local.json` byte-identical to their pre-run `sha256sum`.

## Stopping number

At least one captured reply that reproduces `retry=skip:block-id-set`, with the emitted id sequence
printed beside the requested one, and the failure class named (repeat / omission / merge / embedded
newline).

## Done when

- The captured reply and both id sequences are in the result file, not paraphrased.
- The failure class is named, and the fix it implies is either a one-line parser change with a
  regression test named, or an explicit "not fixable in the parser" with the reason.
- The lane is restored and the sample configs are byte-identical (`sha256sum` before and after).
- No commit from the experiment run; the controller gates and commits.

<!-- provenance: row=e98978ffde93 -->