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

- [x] Stop the GPU hog and check the lane: `ssh boris@borispc3.ai 'docker stop vllm-coder'`, then
  `curl -s http://borispc3.ai:7869/v1/models` answers and `ssh boris@borispc3.ai 'curl -s
  http://localhost:7869/api/ps'` shows the gemma tag at ~100 % GPU after one warm 4-line request.
  The `:4001` gemma-vllm lane stays down; it refuses connections on the box and on `borispc3.ai`.
- [x] Export the lane and prepare the chapters, then run arm A:
  `MT_LLM_PROVIDER=ollama MT_LLM_BASE_URL=http://borispc3.ai:7869/v1
  MT_LLM_MODEL=igorls/gemma-4-12B-it-heretic-GGUF:latest MT_LLM_CACHE=false
  MT_LLM_REASONING_EFFORT=none MT_TRANSLATE_BLOCK_LINES=4` and, in `samples/sample2-practical`,
  `pnpm run book -- --label t577a1`. Write the same values into any `mt.local.json` the sample
  imports, because settings outrank env.
- [x] Run arm B the same way with `--label t577b1` on the same tree, cache off.
- [x] Read the numbers: `jq '.stages.chapters.ms' runs/<label>/timings.json` for the stage wall, and
  `grep -n 'retry=' .mt/runs/<id>/logs/tool-chapter-body-translator-4.log` plus the per-chapter
  `calls=` lines for the retry and call count. Drop and rerun an arm that shows any `retry=`.
- [x] Restore the lane: `ssh boris@borispc3.ai 'docker start vllm-coder'`, then `/v1/models`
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

## Result

Graded 2026-12-07 14:40 by the controller. Arm A only; arm B was never run (the run closed at its
70-minute cap). Both attempts are the same tree `0ec144a0`, 21 chapters, block 4, cache off,
`igorls/gemma-4-12B-it-heretic-GGUF:latest`.

- `t577a1`: chapters `1128155` ms, rc 0, **dirty** — one `retry=skip:block-id-set` on ch13
  (ch13 `calls=8 fallbackLines=4`).
- `t577a2`: chapters `1103245` ms, rc 0, `grep -c 'retry='` = **0**, 85 calls (20 x 4 + 1 x 5), one
  fallback line (ch12 `lines=15 calls=5 fallbackLines=1`). Re-read with
  `jq -r '.stages.chapters.ms' runs/t577a2/timings.json`.
- Same-tree repeat spread **2.26 %** (1128155 vs 1103245), which is above the 2 % band this plan
  pre-registered. The retry class T576 fixed (partial reply) is gone from both attempts;
  `block-id-set` survives once in two attempts.
- Against the T569 controls (1173.38 / 1153.68 s, tree `e1bbbb9c`): -70.1 s (**-5.98 %**) and
  -50.4 s (**-4.37 %**), i.e. it straddles the 5 % gate. Per call 12.98 s here against 12.10 s
  there, so the wall fell with the call count while the lane itself got slower.
- Verdict: the retry volume is no longer the dominant wall term, and the wall difference is **not
  measurable** on this lane — the repeat spread alone (2.26 %) is half the claimed delta, and the
  control arms come from another tree and session. The row is closed with that number; arm B would
  spend a second 25-minute lane outage to test a 2 % band that two same-tree attempts already
  exceed.

  Reopen trigger: a lane whose two same-flag repeats of the 21-chapter stage agree within 1 %, or a
  change that removes >= 12 calls and is checked against an arm of the same tree and session.

- `vllm-coder` restored: `/v1/models` 200, `nvidia-smi` 13 770 / 13 738 MiB per card, `ollama ps`
  empty, no translate process alive.

## Result

Graded 2026-12-07 15:00 by the controller. Every number was read from the run files in
`samples/sample2-practical/`, not copied from the arm reports.

**Arms, same tree, block 4, cache off, ollama `igorls/gemma-4-12B-it-heretic-GGUF:latest`:**

| arm | run id | chapters ms | `retry=` lines | calls | fallbackLines |
| --- | --- | --- | --- | --- | --- |
| a1 (discarded) | `4d37e9a9-20261207-rose-zwod` | 1128155 | 1 | 89 | 5 |
| a2 | `4d37e9a9-20261207-blue-elhg` | 1103245 | 0 | 85 | 1 |
| b1 | `4d37e9a9-20261207-teal-e7gt` | 1101318 | 0 | 85 | 1 |

Arm a1 was discarded under the pre-registered rule: chapter 13 logged one
`retry=skip:block-id-set` and paid `calls=8 fallbackLines=4` for it. The controller ran arm b1 on
the same tree and the same lane.

**Stopping number met.** Both clean arms ran the full 21 chapters with `retry=0` on every chapter,
chapters 4 and 6 included, and the two stage walls differ by 1.927 s (1103.245 s against
1101.318 s) = **0.17 %**, inside the 2 % limit. Each clean arm is 20 chapters at
`calls=4 fallbackLines=0` plus chapter 12 at `calls=5 fallbackLines=1`.

**Wall before and after the fix.** The T569 pre-fix control arms on the same lane were 1173.38 s
(97 calls, 11 fallbackLines) and 1153.68 s (90 calls, 3 fallbackLines), mean 1163.53 s. The fixed
tree sits 60.3 s (a2) and 62.2 s (b1) below that mean, -5.18 % and -5.35 %. The same-tree spread
is 1.71 % for the T569 pair and 0.17 % for the T577 pair, so the 5 % gap is 3x the widest
same-tree spread and about 30x the fixed pair's spread.

**Verdict.** The retry volume, not the prompt order, was the dominant term of the chapters-stage
wall. Removing the mistyped-`</related>` class took the retry count from 1 per 2 attempts to 0 per
attempt, the calls from 90-97 to 85, and the stage wall about 5 % below the pre-fix arms. The
T569 prompt-order delta stayed below 1 %, so the reorder stays unfalsified: it neither helps nor
hurts, and the 5 % that the gate was waiting for came from the retry fix.

**Limits.** The before-and-after pair was measured about two hours apart, so the 5 % carries the
lane drift of that window. The two clean arms of the fixed tree agree to 0.17 %, which bounds the
within-arm noise of the measurement but not the drift between the T569 and T577 windows.

**Residual.** Chapter 12 costs one fallback line in every clean arm, and chapter 13 hit one
`skip:block-id-set` retry in arm a1. Both belong to a different retry class than the mistyped
wrapper; board row T578 tracks the block-id-set class.

**Lane.** The ollama model was unloaded and `vllm-coder` was started again after the arms; both
sample config files came back byte-identical (`mt.json` sha256 `3ffd86c2...`, `mt.local.json`
sha256 `8f13ff4d...`, unchanged before and after).

<!-- provenance: row=98790b56eb6a -->
