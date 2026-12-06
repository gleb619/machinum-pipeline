# T547 — n-gram speculative decoding on the translator lane

## Keywords

Keywords: vLLM, speculative decoding, ngram, num_speculative_tokens, prompt_lookup_max, gemma-vllm, translator lane, chapters stage, decode-bound

## Goal

Measure whether the translator lane is decode-bound and whether vLLM n-gram speculation cuts the chapters
stage wall time. The protocol below fixes the arms and the adopt/falsify rule.

Source (read 2026-12-06, via tunnelstack webbridge + vLLM docs):
vLLM "Speculative Decoding" and "N-Gram Speculation" pages
(`https://docs.vllm.ai/en/latest/features/speculative_decoding/n_gram/`). vLLM calls n-gram
speculation "lightweight and easy to enable" with "low to medium gain" at low QPS and "medium
gain" at high QPS, and warns it is not optimized for every dataset.

## Question

Is the translator lane decode-bound, and does n-gram speculation cut the chapters stage?

Evidence for decode-bound: today block 2 (161 calls, shorter sequences) was 3-5 % faster than
block 4 (85 calls) and `--max-num-batched-tokens 16384` changed nothing while prefix caching
already hit 88 %, so prefill is amortised and the remaining cost is generated tokens.

## Arm

- Control: block 4, concurrency 12, content gate on — today's warm arm at
  **126.58 s / 128.52 s** chapters stage (`docs/plans/weekend-2026-12-06.md`, W1).
- Treatment: same container, one flag added to the `gemma-vllm` `docker run`:
  `--speculative-config '{"method":"ngram","num_speculative_tokens":5,"prompt_lookup_max":4}'`.
- Full 21 chapters, `backup --label ngram` before the arm, lane restored afterwards.

## Adopt / falsify

- Adopt only if chapters wall ≤ **120.2 s** (5 % under 126.58 s), `lint:parity` 21/21, audit
  0 parity / 0 metadata / 0 foreign-script, every chapter ratio in 0.95-1.06, and both known
  loss sentences (chapter 12 fog, chapter 18 Emeka) present.
- Falsify if wall ≥ 120.2 s, or if the engine log reports zero accepted tokens, or if VRAM
  headroom pushes concurrency below 12.
- Under 5 % is noise: report "not measurable with this run", not a winner.

## Risk

vLLM's own note says gain is workload-dependent; translation repeats glossary names, which
should raise acceptance, but nothing guarantees it. Known upstream bug: default
`prompt_lookup_min=2` misbehaves with Qwen3 tool calls — not our workload (Gemma 4 12B, no
tools), but check the log.

## Steps

- [ ] Run the control arm (block 4, concurrency 12, content gate on) and record the chapters-stage wall time.
- [ ] Run the treatment arm on the same container with `--speculative-config '{"method":"ngram","num_speculative_tokens":5,"prompt_lookup_max":4}'`, after `backup --label ngram`.
- [ ] Restore the lane, then compare both arms against the adopt/falsify rule.

## Done when

- Both arms report a chapters-stage wall time and the pair is judged by the adopt/falsify rule above.
- `lint:parity` is 21/21, the audit reports 0 parity / 0 metadata / 0 foreign-script, every chapter ratio is 0.95-1.06 and both known loss sentences are present.
- The outcome is recorded on the board row: adopt, falsify, or "not measurable with this run".

## Time

Planned: 2h
Estimated: -
