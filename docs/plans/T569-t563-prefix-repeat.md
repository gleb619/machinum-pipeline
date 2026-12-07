# T569 — repeat the T563 prefix A/B on retry-free arms

## Keywords

translate.system.md, glossaryBlock, buildTranslationPrompt, APC, prefix caching, run-book,
samples/sample2-practical, runs/t563a, runs/t563b, retry:partial, fallbackLines, timings.json,
tool-chapter-body-translator-4, audit_translation.py, MT_TRANSLATE_BLOCK_LINES

## Goal

Decide T563 on a pair whose call counts are equal, so the wall delta measures the prompt order and
not retry volume.

The 2026-12-07 pair left this undecided. A (control, `e1bbbb9c`) ran the chapters stage in 161.93 s
with 85 calls; B (T563, `4aef4f10`) took 176.81 s with 91 calls. B's ch13 hit a `retry:partial`
storm (`calls=10 fallbackLines=4 retries=2`) and carried six of the six extra calls. At equal work
(19 chapters with `calls=4` and `fallbackLines=0` in both arms) B was faster in 18 of 19, median
-2.53 s (-9.1 %).

## Time

Planned: 40m
Estimated: 10m27s

## Steps

- [ ] Lane (revised 2026-12-07 09:12): the `:4001` gemma-vllm lane stays down. Serve both arms from the
  box ollama (`http://borispc3.ai:7869/v1`) with `igorls/gemma-4-12B-it-heretic-GGUF:latest`
  (7.4 GB Q4_K_M on disk; the T563 arms' `gemma-4-12B-it` id is not a tag on that server).
  `vllm-coder` holds 13 730 MiB per card and starved the model into a 15 % CPU / 85 % GPU split
  (probe 2026-12-07 09:05: 60 tokens in 10.0 s), so the lane goes down for the window and comes back
  in *Done when*: `ssh boris@borispc3.ai 'docker stop vllm-coder'`, then after the runs
  `ssh boris@borispc3.ai 'docker start vllm-coder'`. Export before the runs, and write the same
  values into any `mt.local.json` the sample imports (settings outrank env):
  `MT_LLM_PROVIDER=ollama MT_LLM_BASE_URL=http://borispc3.ai:7869/v1
  MT_LLM_MODEL=igorls/gemma-4-12B-it-heretic-GGUF:latest MT_LLM_CACHE=false
  MT_LLM_REASONING_EFFORT=none MT_TRANSLATE_BLOCK_LINES=4`.
- [ ] Check the box: the ollama lane answers `/v1/models`, `ssh boris@borispc3.ai 'curl -s
  http://localhost:7869/api/ps'` shows the gemma tag at ~100 % GPU after one warm 4-line request,
  and `pgrep -fa 'pipelines/(chapters|translate-chapters)'` is empty.
- [ ] Warm the lane with one 4-line block prompt and discard that timing. Run 0 after an engine start
  compiles Triton kernels and reads as a 2x regression.
- [ ] Arm A: scratch worktree on `e1bbbb9c`, `pnpm --filter @mt/tools build`, then
  `pnpm run book -- --label t568a<N>` in `samples/sample2-practical`.
- [ ] Arm B: same on `4aef4f10`.
- [ ] Drop and rerun any arm whose chapters log shows `retry=` (`grep -n 'retry=' .mt/runs/<id>/logs/
  tool-chapter-body-translator-4.log`). Pre-register four arm runs at most (A, B, A, B).
- [ ] Read wall from `jq '.stages.chapters.ms' runs/<label>/timings.json` and calls from the
  per-chapter `calls=` lines.
- [ ] Run `python3 ~/.hermes/skills/software-development/machinum-pipeline-dev/scripts/
  audit_translation.py --src normalized --dst ru` on each arm.

## Stopping number

Two retry-free pairs, chapters stage wall down >= 5 % in both pairs with call counts equal within
2. Quality gates unchanged: parity 21/21, 0 metadata leaks, 0 foreign characters, every per-chapter
length ratio in 0.95-1.06, ch12 fog sentence and ch18 Emeka present.

Anything less is falsified: revert the template move from `4aef4f10` to glossary-first and gate it.

## Done when

- Two retry-free pairs are recorded with wall, calls and the per-pair delta.
- The verdict is written into `docs/plans/T563-stable-prefix.md` and the board row is closed.
- On a win the number is quoted with its pair count; on a loss the revert exists as a gated commit.
- No commit from the experiment run; the controller gates and commits.
- `vllm-coder` is up again: `ssh boris@borispc3.ai 'docker start vllm-coder'`, then `/v1/models` answers,
  one real completion (`-H 'Content-Type: application/json'`) returns text, and `nvidia-smi` shows
  13.7 GiB per card again.
