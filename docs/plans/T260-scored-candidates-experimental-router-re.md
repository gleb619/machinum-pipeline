# T260 — Scored candidates: experimental router + remote ollama machinum:4b profile

## Keywords

Keywords: ollama, machinum:4b, MT_OLLAMA_URL, quota, keepalive, experimental

## Goal

The first real two-candidate experiment: one free OpenRouter id and the user's own small model on the
remote GPU box (`machinum:4b` via ollama), scored per block. Hypothesis: the local 4B model is fast
and free but weaker per line; the free cloud model is slower and rate-limited but better. Scoring per
block should take the better of the two and keep both costs down — and the same wiring must work for
`summary`, `proofread` and `titles` without new code.

Prerequisites: T256 (scorer), T257 (fan-out), T258 (config). Do not start before those are Done.
Also read T243 (quota guard) — a scored run doubles the request count, which is the binding limit on
a free tier.

Design (agreed):

- Candidate profile (never a hard-coded endpoint):
  ```json
  "llm.candidates.translate": [
    { "tool": "router", "model": "particle-ai/particle-1:free", "use": "vault://openrouter-loop/<id>" },
    { "tool": "ollama",  "model": "machinum:4b", "baseUrl": "http://<gpu-host>:<port>/v1" }
  ]
  ```
  The ollama side needs `MT_OLLAMA_URL` **with `/v1`** and, for a thinking-family model,
  `MT_LLM_REASONING_EFFORT=none`; a 4B model must be checked for `contentChars > 0`, not just HTTP 200.
- Quota maths before the run: 21 chapters × 3 blocks × 2 candidates ≈ 126 block requests plus the
  analysis stages — state the number in the report, and run with `MT_SCORED_MAX_CANDIDATES=2`,
  `MT_LLM_CACHE=1`.
- Success criteria for the experiment: parity 21/21, name variants 0 (the T256 scorer must prefer the
  reply that respects the pinned glossary), wall time no worse than the current 649 s translation
  stage, and a per-candidate win-rate in the report (`router` vs `ollama`). A tie is a valid result.
- Deliverable is a numbers report plus a recommendation (keep scoring on for translate? for summary?),
  not a code change beyond the profile.

## Time

Planned: 1h
Estimated: 15m

## Steps

- [ ] Check backend health first: `pnpm run check-llm` with both candidates configured, confirm the
      ollama model answers with non-empty content at the stage's token budget
- [ ] Run 2 chapters scored (`MT_ONLY_CHAPTERS=1,2 MT_SCORED=1`), report parity + win rate
- [ ] Full book scored: `pnpm run book -- --label E-scored`, backup, `pnpm run compare C-index-termsoff E-scored`
- [ ] Read the Names + Time sections of the report; write the win-rate table by candidate
- [ ] Recommendation paragraph: which stages should keep scoring, with the measured numbers

## Done when

- `reports/compare-C-index-termsoff-vs-E-scored.md` exists and its verdict names the speed and quality
  winner
- The report states the request count and the per-candidate win rate, and the recommendation is either
  "keep MT_SCORED for translate" or "revert to single-candidate" — with numbers, not an opinion

<!-- provenance: row=3154e33f9018 layout=347ba342e2da -->
