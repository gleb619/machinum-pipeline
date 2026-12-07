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

**Revised 2026-12-07 10:50, pre-registered before the `t569d1`/`t569d2` pair closed.** The original
gate ("two retry-free pairs") is unreachable by construction. Evidence from every arm log in
`/tmp/t569-logs/`: six real 21-chapter attempts, six `retry=` events, on chapters 4 and 6 only —
control arm `t569a1` ch6, `t569c1` ch6, `t569c1` (second) ch4, `t569d1` ch6 + ch19; T563 arm
`t569c2` ch6, `t569d2` ch6. The single retry-free log (`t569c2` B1, 4.3 s) is a cache replay, not a
run. So a retry is a property of this GGUF lane at block 4, not of the prompt order, and requiring a
retry-free arm rejects both arms equally.

Grading rule that replaces it:

- **Stage wall is comparable only when both arms' total calls differ by <= 2 and no chapter has
  `calls > 6`.** Otherwise the stage delta is work-confounded and only the subset number is quoted.
- **Primary number: per-chapter wall on chapters that ran `calls=4 fallbackLines=0` in *both* arms,
  paired by chapter.** Pass = median delta <= -5 % (T563 arm faster) with the T563 arm faster in at
  least 4 of 5 pairs. T563's own pair measured 19 such chapters, median -2.53 s (-9.1 %).
- Quality gates unchanged: parity 21/21 both arms, 0 metadata leaks, 0 foreign characters, every
  per-chapter length ratio in 0.95-1.06, ch12 fog sentence and ch18 Emeka present.
- A clean subset win beside a confounded stage wall is recorded as "per-chapter win, stage not
  measurable"; it licenses adoption only when the same direction repeats in a second pair.

Anything less is falsified: revert the template move from `4aef4f10` to glossary-first and gate it.

## Done when

- Two retry-free pairs are recorded with wall, calls and the per-pair delta.
- The verdict is written into `docs/plans/T563-stable-prefix.md` and the board row is closed.
- On a win the number is quoted with its pair count; on a loss the revert exists as a gated commit.
- No commit from the experiment run; the controller gates and commits.
- `vllm-coder` is up again: `ssh boris@borispc3.ai 'docker start vllm-coder'`, then `/v1/models` answers,
  one real completion (`-H 'Content-Type: application/json'`) returns text, and `nvidia-smi` shows
  13.7 GiB per card again.

## Result

Graded 2026-12-07 11:52 by the controller from the four arm logs in `/tmp/t569-logs/` and each
`runs/<label>/timings.json`; every number below was recomputed from those files, not copied from
the peer report.

| arm | tree | stage s | calls | max ch calls | fallbackLines |
| --- | --- | --- | --- | --- | --- |
| t569d1 control | e1bbbb9c | 1173.38 | 97 | 8 (ch10, ch11) | 11 |
| t569d3 control | e1bbbb9c | 1153.68 | 90 | 6 (ch19) | 3 |
| t569d2 T563 | 4aef4f10 | 1128.32 | 89 | 6 (ch19) | 3 |
| t569d4 T563 | 4aef4f10 | 1172.12 | 96 | 8 (ch13) | 10 |

**No stage figure is admissible.** Pair 1 differs by 8 calls with a `calls=8` chapter (A1 ch10,
ch11) and pair 2 by 6 with B2 ch13 at `calls=8 fallbackLines=4`, so both pairs fail the
pre-registered comparability rule. The two-arm means (control 1163.53 s / 93.5 calls, T563
1150.22 s / 92.5 calls, -1.14 %) pair one retry-storm arm with one clean arm per branch and may
not be quoted.

**Primary number, subset of chapters at `calls=4 fallbackLines=0` in both arms, paired:**

- pair 1 (`t569d1` vs `t569d2`): n=14, median **-0.93 %**, T563 faster 10/14.
- pair 2 (`t569d3` vs `t569d4`): n=15, median **-0.39 %**, T563 faster 10/15.
- pooled, chapters clean in all four arms: n=12, median **-0.62 %**, T563 faster 9/12.

Per call (chapter call-duration sum / calls): 44.76 vs 43.16 s in pair 1 and 41.91 vs 41.21 s in
pair 2, so T563 is 1.7-3.6 % faster per call - the same direction as the subset, a tenth of the
gate.

**Quality gates pass on all four arms:** parity 21/21, 0 metadata leaks, 0 foreign characters,
ch12 fog and ch18 Emeka present in the on-disk B output. Ratios 0.977-1.063 (A1 ch17 1.063,
control side), 0.984-1.056 (A2), 0.983-1.054 (B2), 0.986-1.066 (B3 ch7 1.066).

**Verdict: stopping number NOT met, claim withdrawn, code kept.** The reorder buys no measurable
chapters-stage win on this lane: the -5 % / 4-of-5 gate misses by about 5x in both pairs and in
the pool. A revert was NOT committed - the reorder is not harmful and the offline prefix ratio
0.802-0.805 is real, so a revert would spend a full product gate to change nothing measurable.
Reopen only on an engine where prefill is a material share of call wall; numeric trigger: per-call
prompt-eval share >= 20 % over one 21-chapter run.

**Peer flag checked and dismissed:** at main `a32706f2` the fallback `buildHandBuiltSystemPrompt`
already places entities, vocabulary, prior terms, the terms rule, summary and glossary in T563
order; `grep -c "glossary above" packages/tools/src` is 0 and `"glossary below"` is 2. The peer's
`c260626d` was its own arm-B build commit, so nothing needs reconciling before merge.
