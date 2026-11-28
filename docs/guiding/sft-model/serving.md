# SFT — serving numbers, tokenizer economics, eval practice

> Part of [the SFT guide](../sft-model.md).

## 14. Second sweep — serving numbers, tokenizer economics, SFT lessons, evaluation practice

Numbers below come from the 20 Habr posts read in the second sweep; each claim is attached
to the post that states it (§14.7). Where a source reports no measurement, it says so.

### 14.1 Serving 7–9B at 128 K on 16 GB — what is actually measured

- **Weights:** `Q4_K_M` is the default recommendation in the Russian quant survey; ~4.9 GB
  for 8 B. `Q5_K_M` when VRAM is spare, `Q8_0` near-lossless, `Q2_K` only for weak hardware.
- **KV on stock llama.cpp:** 128 KB/token × 131 072 = 16 GiB FP16, **8 GiB at `-ctk q8_0
  -ctv q8_0`** → with weights that is **~12.9 GiB**, which fits 16 GB with little slack and
  forbids a draft model. `-ctk q8_0 -ctv q4_0` (§3) is the tighter variant.
- **KV on the TurboQuant fork:** `-ctk tbqp3 -ctv tbq3` is advertised at **4.71×** less
  memory, i.e. ~3.4 GiB KV and **~9.3 GiB total** at 128 K. Measured on a 27 B model at
  256 K: ~18 GB stock 2-bit vs **~12 GB** with TurboQuant, **~45–50 tok/s**; the vendor
  claims the KV at that setting is ~8 % better than FP16 and 2-bit weights keep ~95 % of
  FP16 quality. Caveat: CUDA-only fork, no CPU/Vulkan backend, and `tbq*` does not exist in
  stock llama.cpp.
- **imatrix calibration (worth doing for a literary model):**
  `llama-imatrix -m model-F16.gguf -f calib.txt -o model.imatrix.gguf --n-gpu-layers 10`
  on ~500 samples of Russian Wikipedia (`wikimedia/wikipedia`, `20231101.ru`), then
  `llama-quantize --imatrix model.imatrix.gguf model-F16.gguf model-Q4_K_M.gguf Q4_K_M`.
  The imatrix file is 1–2 MB for dense models. The post's framing is useful: calibration is
  "LoRA in reverse" — quantisation error is weighted by what the production text actually
  exercises, so calibrate on *your* chapters, not on Wikipedia, if you can.
- **Weight quantisation, measured** (llama.cpp, Llama-3.1-8B-Instruct, FP16 = 14.96 GiB,
  13 schemes, GSM8K / HellaSwag / IFEval / MMLU / TruthfulQA / WikiText-2 PPL):

  | Quant | GiB | Avg score | IFEval | PPL |
  | --- | --- | --- | --- | --- |
  | F16 | 14.96 | 69.47 | 78.93 | 7.32 |
  | Q3_K_S | 3.41 | 65.49 (−5.7 %) | 73.89 | 8.96 |
  | Q3_K_M | 3.74 | 68.07 | 77.19 | 7.96 |
  | Q3_K_L | 4.02 | 68.78 | 79.14 | 7.81 |
  | Q4_0 | 4.33 | 67.98 | 77.46 | 7.74 |
  | **Q4_K_S** | **4.36** | **69.17** | **80.26** | 7.62 |
  | Q4_K_M | 4.58 | 69.15 | 79.06 | 7.56 |
  | Q5_0 | 5.21 | 69.92 | 80.14 | 7.43 |
  | Q5_K_M | 5.33 | 69.36 | 78.67 | 7.40 |
  | Q6_K | 6.14 | 69.23 | 77.63 | 7.35 |
  | Q8_0 | 7.95 | 69.41 | 78.79 | 7.33 |

  Everything from 4 to 8 bit is inside noise of FP16; **degradation starts at 3 bit**, and the
  first thing to break is *format compliance*, not reasoning: GSM8K strict-match collapses
  24.64 → 9.86 (Q3_K_M) and → 10.54 (Q3_K_L) while flexible-extract stays ~73–74. For a
  protocol model that is the failure mode that matters. **Q4_K_S is the smallest safe quant**
  (IFEval 80.26 vs 78.93 at F16), **Q5_0** buys margin for +0.85 GiB, and 3-bit is out. The
  study tested neither imatrix nor i-quants, so verify the parser end-to-end after quantising.
- **Practical command (stock build, 128 K, 8 B):**
  `llama-server -m model-Q4_K_M.gguf -c 131072 -ngl 99 -fa --no-context-shift -ctk q8_0 -ctv q4_0 --port 8080`.

Two warnings that came out of the same posts: the 27 B article's 8 GB/12 GB figures are for
2-bit weights, not for 8 B at Q4; and one Russian report had a GGUF export of a
sparse-attention model break past 128 tokens (PPL 10 → 50) until a patch was applied — after
any conversion, re-measure long-context perplexity instead of assuming parity (§14.3).

### 14.2 Tokenizer economics decides cost per character, not per token

Measured characters-per-token on Russian text, 11 tokenizers (higher = cheaper):

| Tokenizer | RU chars/token | RU/EN ratio |
| --- | --- | --- |
| YandexGPT 5 Lite | 5.11 | 0.91 |
| GigaChat 3 | 4.87 | 0.96 |
| Grok 4.7 / o200k / Gemini 3.7 Flash / GLM-5.3 | 4.05 / 4.01 / 3.98 / 3.89 | 1.18–1.23 |
| DeepSeek V3/V4 | 3.44 | 1.38 |
| Qwen 3 | 3.13 | 1.52 |
| Kimi K3 | 2.56 | 1.86 |
| cl100k (GPT-4) | 2.29 | 2.09 |
| Claude Opus 5 | **1.03** | **2.96** |

Consequences that matter for a Russian pipeline:

- A ~6-character Russian word is **~1.5 tokens** on o200k-class tokenizers but **~5.8 tokens**
  on the worst one — the same manuscript can cost 4–5× more context.
- A 500 k-character novel is ~125 k tokens on o200k and ~485 k on the worst tokenizer, so
  "does it fit in 128 K" is a property of the tokenizer as much as of the model.
- At equal list price per token, Russian costs **3.9×** more on the worst tokenizer than on
  GPT-5.5-class (531.8 vs 137.7 ₽ per million characters). Price per token is not the
  decision variable — price per million characters is.
- Russian-native tokenizers (YandexGPT, GigaChat) put *more* Russian than English per token,
  so a RU-heavy pipeline can be cheaper per character at a higher per-token price.
- Tooling: `github.com/donseo-info/ru-token-tax` (★2) — the measurement harness behind that
  table.
- **Data and vocabulary beat parameters for a narrow direction.** The VK RU↔KK system is a
  197 M-parameter T5 trained from scratch on 9 054 960 pairs (after cleaning down from
  ~12.3 M), joint SentencePiece vocabulary of **8 000** — a 16 000-unit vocabulary was
  measurably worse — and it beat T5-Large (738 M) and every NLLB size on RU→KK chrF
  (+22.16 chrF over NLLB-200 3.3 B on the LoResMT 2026 test set). Two takeaways: aggressive
  near-duplicate removal (MinHash-LSH) *hurt* and was dropped, and for one narrow translation
  direction a small model plus a curated corpus is competitive. Models: `deepvk/kazRush-ru-kk`,
  `deepvk/kazRush-kk-ru` (0.2 B each).

### 14.3 What SFT actually changes — evidence from Russian runs

- **Template beats prose.** In the ruGPT-3 XL 1.3B SFT run, `<|user|>…<|assistant|>…<|endoftext|>`
  converged better and was more stable than «Вопрос:/Ответ:», and evaluation prompts had to
  reproduce the template exactly, trailing role marker included.
- **Select checkpoints by generation, not by loss.** The WH40K SFT run went from loss 3.7 to
  2.1 while output degraded into loops, tautology and entity swaps; 15 epochs on a small QA
  set is overfitting with a falling loss curve.
- **SFT costs domain ability.** The 112 M Russian model reports BPC before → after SFT:
  web 1.18 → 1.22, articles 1.02 → 1.07, chat 0.92 → 0.91. Chat improves, everything else
  regresses — so log prose BPC on held-out chapters, not only instruction-following scores.
- **Scale of the SFT set matters less than curation, but the ceiling is real.** A working
  chat model came from 31 k curated records (42 M tokens, 2 epochs, ~1.5 h/epoch on
  ruGPT-3 XL), while full FT on 1.8 M records (0.92 B tokens) wrecked the same model
  (forgetting, keyword soup, topic drift). At 7–9 B, use LoRA/QLoRA for any large or mixed
  set; full FT only on curated prose.
- **Prompt length as a data problem.** The Yandex Cloud LoRA run (Qwen-class base,
  YandexGPT Lite) reached **9.5/10** on strict-format tasks from **~1 000 pairs**, against
  6/10 for prompt-tuning with 10–100 examples; 90 % of the gain came from the first 20 % of
  examples, which is an argument for diversity over volume. Its failures were not Russian
  grammar but over-long, overloaded instructions and format drift (§9).
- **DoRA is a dead end here.** 2–2.7× slower and **no GGUF conversion** in that run.

### 14.4 Preference tuning: the real memory numbers

| Method | Models in memory | 7 B memory (FP16) | Data |
| --- | --- | --- | --- |
| RLHF + PPO | 4 (policy, ref, reward, critic) | ~112 GB peak | tens of thousands of pairs |
| DPO | 2 (policy + frozen ref) | ~56 GB | preference pairs |
| SimPO / ORPO | 1 (no ref model) | below DPO | preference pairs |
| KTO | 2 | — | binary good/bad labels |

DPO settings named: lr **5e-7…5e-6** (5–50× below SFT), beta 0.1–0.5 (start 0.1), r 16,
1–3 epochs, batch 4–8. Data rule: **2 000 pairs over 1 000 distinct prompts beats 10 000
pairs over 500 prompts**; inter-annotator agreement below 70 % means the pairs are noise
(use IPO instead). Reported DPO gains: parity with RLHF within ±1–2 %, but a 10–15 %
off-distribution drop to watch for.

This is stricter than the "~160 GB" figure quoted earlier from the MTS post: 56 GB is the
FP16 estimate for 7 B, 160 GB is what the MTS team measured for their setup. Either way the
conclusion holds — DPO does not fit 16 GB at 8 K context; it fits only with a much shorter
`max_length` and a 4-bit policy, or on a single-model variant (SimPO/ORPO).

### 14.5 Evaluation practice worth copying

- **Three judges from different vendors, never one**, and never let a model judge its own
  output. The measured self-judging bias was **+0.7** (one vendor) and **+1.1** (another);
  after excluding self-judging the ranking changed. Per-question disagreement above 2 points
  ran at 25 % / 21 % / 7 % / 4 % across the four weaker models — that spread is the error bar
  your single-judge number hides.
- **Add an explicit target-language dimension** scoring grammar, terminology and *absence of
  calques*, with hard floors: a refusal caps the accuracy score, a non-Russian answer scores
  zero on that dimension. This is the one dimension that separates "fluent" from "translated".
- **Rank error types by frequency, then work the top bucket.** The localization post's
  taxonomy — translation errors >80 %, idiom errors, omissions — maps almost directly onto
  literary work: idiom/proverb, culture-bound realia, dialogue register, allusion, and
  terminology consistency across chapters.
- **The glossary is a precondition, not an output.** Two documented failures: «брак» read as
  "marriage" instead of "defective goods" without context, and a translator's
  «Северус Снегг» → «Злодеус Злей», which changed how readers experienced the character.
  Names, nicknames, invented terms and honorifics must be fixed before generation and
  re-checked after.
- **Fix the harness before believing a score:** reproducible stratified sampling with a seed,
  temperature 0, reference answers with citations, and a token budget that survives reasoning
  models. Reported harness failures: a non-ASCII header killed 400/400 requests; reasoning
  truncation produced 77/200 empty answers; a judge returned truncated JSON on 200/200 calls.
- Benchmark to copy the protocol from: `github.com/csylabs-org/lii-sport-bench-ru` (655
  expert questions, 4-dimension judging prompt, ~$150 for the whole 3-judge run).

### 14.6 Data sizing and protocol-specific rules

- **30–50** validated examples are enough for style transfer with a strong model; converting a
  base model into an instruct model takes tens of thousands. For a *protocol* (structure, not
  tone) start at **300–500 hand-validated triples** — ~10× the style floor, ~1 % of the
  instruct scale.
- **Schema-validity rate is the primary metric**, not accuracy: an executable gate
  (parser/regex/JSON schema) discards non-conforming replies, and the pass rate is the number
  you optimise.
- **Packing only with an explicit per-sample EOS/terminator**, otherwise the protocol boundary
  leaks between packed samples. Saiga's per-message tokenisation with `-100` labels is the
  same idea from the other side.
- **Negatives are first-class data**: inputs that must yield a refusal or a fixed error
  envelope. Both named failure modes ("correct but inadequate", "accuracy fluctuates on edge
  cases") come from an unconstrained output space, not from too few positive examples.
- **If the set is model-generated, check it structurally** before training: marker n-grams,
  reply-length distribution, per-field value entropy. The Sber series formalises the test —
  a node with α > 0.5 of its neighbours inside its own block, a Laplacian spectrum clustered
  near zero, a marker token with Pr(T) ≈ ε on real data and ≫ ε on synthetic.
- **Prefix tuning is worth exactly one arm.** The published 0.1 %-of-parameters result
  (≈ full FT in low-data regimes) is GPT-2-era and about style/context steering; it cannot be
  merged into weights, so it costs permanent inference overhead. One 1–2 day A/B against
  QLoRA on identical data, otherwise skip.
- **If you extend the tokenizer, train the token-vector matrix and `lm_head`.** With an unchanged
  tokenizer (the plan here) leave both alone.

### 14.7 Sources for this section

`habr.com/ru/companies/raft/articles/932504/` (Qwen3-8B QLoRA on a 4090, seven runs) ·
`habr.com/ru/companies/otus/articles/935286/` (LoRA/QLoRA overview) ·
`habr.com/ru/articles/1059792/` (27 B at 256 K in 8–12 GB, TurboQuant) ·
`habr.com/ru/companies/cloud_ru/articles/1069004/` (quantisation ladder) ·
`habr.com/ru/articles/953682/` (imatrix calibration) ·
`habr.com/ru/companies/vk/articles/1103230/` (kazRush, data over parameters) ·
`habr.com/ru/articles/1089148/` (tokenizer cost per character) ·
`habr.com/ru/articles/1002298/` (RLHF → DPO → GRPO ladder) · `habr.com/ru/articles/972722/` (SFT vs RL) ·
`habr.com/ru/articles/1060976/`, `1098612`, `1016148`, `1045724` (Russian SFT / from-scratch runs) ·
`habr.com/ru/articles/1005160/`, `925886`, `791966` (PEFT comparison) ·
`habr.com/ru/companies/yandex_cloud_and_infra/articles/884336/`, `habr.com/ru/articles/886762/`, `1036448` (evaluation practice) ·
`habr.com/ru/articles/829324/`, `829318`, `habr.com/ru/companies/sberbank/articles/943168/` (SFT data and synthetic-data validation).

Models/artifacts referenced: `deepvk/kazRush-ru-kk`, `deepvk/kazRush-kk-ru` (0.2 B each) ·
`prism-ml/Ternary-Bonsai-27B-gguf` (306 k downloads) · `AmesianX/TurboQuant` (★92) ·
`donseo-info/ru-token-tax` · `csylabs-org/lii-sport-bench-ru` · `Golden-Gekko/LinguaLaboratoriumMechanicus`
(★2) + `GoldenGekko/LinguaLaboratoriumMechanicus` · `lubenkov/jarvis` (★5) + `Eragon1/jarvis-112m` ·
`EvilFreelancer/rugpt3xl-convert` (★2) + `evilfreelancer/ruGPT3XL` (1.42 B) ·
`shannonkun/rugpt3xl-1.3b-sft` (1.42 B; the `-dpo` repo does not exist) ·
`artem-durynin/Unsloth_article` (the Qwen3-8B run's dataset) ·
`ai-forever/fbc3_aij2023` (★21, METEOR metric notes).

---
