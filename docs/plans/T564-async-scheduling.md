# T564 — chapters stage is decode-bound; test `--async-scheduling`

## Keywords

vllm, async-scheduling, decode, chapters, throughput, block4, arg_utils

## Goal

Add `--async-scheduling` to the vLLM arm. The flag overlaps CPU scheduling with GPU compute. The
chapters stage must run at or below 120.25 s. The block-4 control runs at 126.58 s. A run above
120.25 s falsifies the hypothesis.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->

Planned: 1h
Estimated: 15m

## Hypothesis

`--async-scheduling` overlaps CPU scheduling with GPU compute, so the per-step gap inside the
54.6 ms decode step at conc 12 shrinks and the chapters stage drops at least 5 % against the
126.58 s block-4 control.

## Evidence (2026-12-06 17:50, offline)

- Control engine log `out/weekend/CTL-1206b/engine.log`, 14 saturated samples (`Running >= 8`):
  generation 219.9 tok/s median, prompt 653.7 tok/s median.
- Step time 12 / 219.9 = 54.6 ms; per-stream decode 18.3 tok/s; implied 324 output tokens per call.
- 86 calls over 12 lanes at that rate = 129 s against a measured 126.58 s wall: the wall is decode.
- Prefix cache hit tail median 35.3 % (max 48.6), so prefill-side wins (W2, T563) cannot move the wall.
- Image `127.0.0.1:4001/vllm-nightly:nightly` (vllm 0.34.1rc1.dev337+g87d2ad0e7) carries
  `--async-scheduling`, `--async-scheduling-depth`, `--max-async-kv-loads-per-step` (273-flag source
  scan of `vllm/engine/arg_utils.py`); `grep -ci async` on the control log = 0, it was off.

## Steps

- [ ] Open one translator window per `docs/serving-decision.md`, mount `/var2/cuda196`.
- [ ] Arm A: current flags, `backup --label t564a`. Arm B: add `--async-scheduling`, `backup --label
  t564b`. Full 21 chapters, block 4, conc 12, two repeats per arm because the spread is 2 s.
- [ ] Quality rides both arms: `pnpm run lint:parity`, `scripts/audit_translation.py`, per-chapter
  ratios, chapter 12 fog and chapter 18 Emeka sentences.

## Done when

- The chapters stage wall time is at or below 120.25 s in both repeats of arm B, 5 % under the
  126.58 s control.
- `pnpm run lint:parity` reports 21/21 chapters in parity.
- `scripts/audit_translation.py` reports 0 parity, 0 metadata, and 0 foreign.
- Every per-chapter ratio is in 0.95-1.06.
- Chapter 12 fog and chapter 18 Emeka sentences match the control.
- If any check fails, the result is falsified and the flags stay as they are.

## Stopping number

Chapters stage <= 120.25 s (5 % under 126.58 s) with parity 21/21, audit 0 parity / 0 metadata / 0
foreign, every ratio in 0.95-1.06. Anything else: falsified, keep the flags as they are.

## Result (2026-12-06, graded 2026-12-07)

Falsified. Arm A (control) chapters 166.49 / 162.12 s; arm B (`--async-scheduling`) 169.45 /
162.69 s: B is 1.07 % slower on the median and 0.35 % slower best-vs-best, inside the 4.4-6.8 s
within-arm spread. Engine decode did rise 4.5 % (216.0 -> 226.2 gen tok/s, 55.6 -> 53.1 ms/step),
so decode rate is not the wall. Quality: parity 21/21 both arms, audit 0 parity / 0 metadata / 0
foreign, all ratios in 0.95-1.06, chapter 12 fog and chapter 18 Emeka present in both.

The pre-registered 126.58 s bound was the morning arm with `terms=0`; the same-code reference on
the T541 tree is 162-186 s, so the absolute bound was unreachable regardless of the flag. The A/B
is the valid test and it is negative. Evidence: `out/weekend/T564/RESULT.md` (machinum-sft),
run trees `samples/sample2-practical/runs/t564{a,b}-r{1,2}/`. Reproduced by the controller
2026-12-07: chapters ms from `timings.json`, `pnpm run lint:parity` 21/21 OK, audit 0/0/0.

