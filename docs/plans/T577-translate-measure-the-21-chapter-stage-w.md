# T577 — translate: measure the 21-chapter stage wall on the T576 parser fix

## Keywords

blockReplyEntries, translation-reply, retry:partial, fallbackLines, samples/sample2-practical,
timings.json, tool-chapter-body-translator-4, MT_TRANSLATE_BLOCK_LINES, MT_ONLY_CHAPTERS

## Goal

T576 named the cause of the ch4/ch6 `retry:partial` storms: the model closed the wrapper as
`</related>` instead of `</translated>`, the value ran to the end of the reply, `candidateLine`
dropped the line, and the block fell back to a retry. The parser now ends a value at any closing
tag. Two cold ch6 replays then ran at `retries=0` and `fallbackLines=0`, but the stage wall of a
full 21-chapter book on the fixed tree was never measured. T577 measures it.

The number decides whether the T569 question is finally closed. The T569 arms showed a clean-arm
stage spread of 1.7 % and a prompt-order delta below 1 %, so a prompt change could not clear the
5 % gate. If the parser fix removes the retry volume, the stage wall drops by the cost of the
removed calls and the arm spread tightens. If the wall does not move, the retry was not the
dominant term and the remaining spread stays unexplained.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 60m
Estimated: 15m48s

## Steps

- [ ] Stop the GPU hog and check the lane: `ssh boris@borispc3.ai 'docker stop vllm-coder'`, then
  `curl -s http://borispc3.ai:7869/v1/models` answers and `ssh boris@borispc3.ai 'curl -s
  http://localhost:7869/api/ps'` shows the gemma tag at ~100 % GPU after one warm 4-line request.
  The `:4001` gemma-vllm lane stays down; it refuses connections on the box and on `borispc3.ai`.
- [ ] Export the lane and prepare the chapters, then run arm A:
  `MT_LLM_PROVIDER=ollama MT_LLM_BASE_URL=http://borispc3.ai:7869/v1
  MT_LLM_MODEL=igorls/gemma-4-12B-it-heretic-GGUF:latest MT_LLM_CACHE=false
  MT_LLM_REASONING_EFFORT=none MT_TRANSLATE_BLOCK_LINES=4` and, in `samples/sample2-practical`,
  `pnpm run book -- --label t577a1`. Write the same values into any `mt.local.json` the sample
  imports, because settings outrank env.
- [ ] Run arm B the same way with `--label t577b1` on the same tree, cache off.
- [ ] Read the numbers: `jq '.stages.chapters.ms' runs/<label>/timings.json` for the stage wall, and
  `grep -n 'retry=' .mt/runs/<id>/logs/tool-chapter-body-translator-4.log` plus the per-chapter
  `calls=` lines for the retry and call count. Drop and rerun an arm that shows any `retry=`.
- [ ] Restore the lane: `ssh boris@borispc3.ai 'docker start vllm-coder'`, then `/v1/models`
  answers, one real completion returns text, and `nvidia-smi` shows 13.7 GiB per card again.

## Stopping number

Both arms run the full 21 chapters with `retry=0` on every chapter, including ch4 and ch6, and the
two stage walls differ by at most 2 %.

## Done when

- Two 21-chapter runs on the fixed tree are recorded, each with the stage wall in ms and the
  per-chapter call and retry counts.
- `grep -c 'retry=' .mt/runs/<id>/logs/tool-chapter-body-translator-4.log` returns 0 for both arms.
- The stage wall difference between the two arms is at most 2 %.
- The verdict names the stage wall before the fix (1173.38 s and 1153.68 s clean-arm spread from
  the T569 control arms) and after it, and states whether the retry volume was the dominant term.
- `vllm-coder` is up again with 13.7 GiB per card.
- No commit from the experiment run; the controller gates and commits.

<!-- provenance: row=98790b56eb6a -->
