# SFT — cost, providers, field notes

> Part of [the SFT guide](../sft-model.md).

## 11. Opportunities and cost

Prices below are a **snapshot taken 2026-11-08**, read with read-only queries: the
Vast.ai console offer API (`GET /api/v0/bundles/`, no account changes) and the
published Together AI price list. Nothing was rented, purchased or reserved.
Rates move; re-check before committing a budget.

### 11.1 What one adapter actually costs to train

Sizing from §5.5, assuming ~1.5 K tokens per sample:

| Dataset | Tokens processed | Together SFT (Qwen3.5 9B / Llama 3.1 8B) |
| --- | --- | --- |
| smoke — 1.5 K samples × 2 epochs | 4.5 M | $4.00 (minimum charge) |
| full — 15 K samples × 2 epochs | 45 M | **$15.30** |
| heavy — 30 K samples × 3 epochs | 135 M | $45.90 |

Dropping images took the vision bases out of contention: the same run on Gemma 4 31B
VLM would be $47.25 instead of $15.30, and a vision base also costs a projector plus
image tokens at inference. Text-only stays in the cheap lane.

Training this adapter is a **$4–50** decision, not a capital decision. The cost that
matters is iteration count and, above all, **serving** (§11.4).

### 11.2 Together AI — per-token fine-tuning, nothing to operate

Billed per 1 M tokens processed: `dataset tokens × epochs + validation tokens × evals`.
Per-model minimum charge; failed jobs are refunded in full; cancelled or
early-stopped jobs are charged for completed steps only.

| Model | SFT | DPO | Min charge |
| --- | --- | --- | --- |
| Qwen3.5 9B | $0.34 | $0.84 | $4.00 |
| Qwen3.5 4B / 2B / 0.8B | $0.34 | $0.84 | $4.00 |
| gpt-oss-20B | $0.40 | $1.00 | $4.00 |
| Gemma 4 31B (incl. VLM variant) | $1.05 | $2.62 | $4.00 |
| Qwen3.5 27B / Qwen3.6 27B / Qwen3.8 27B | $1.05 | $2.62 | $4.00 |
| Full fine-tune (not LoRA) | +$0.04/1 M on the same models | — | $4.00 |

Estimate before spending: `tg fine-tuning create` prints a price and asks for
confirmation; the console's new-job page shows it once a model and dataset are
chosen; the API has `estimate_price`. Packing on/off changes how tokens are counted
(off: `dataset_length × max_seq_length`).

**Key lever:** `tg fine-tuning download <job> --checkpoint-type merged|adapter`
exports the weights. So the cheap pattern is *train on Together per token, download
the merged weights, serve locally* — no recurring endpoint bill.

Also available: **Post-Training** (sessions + model resources) billed per minute per
active resource on B200 at $11.00/GPU/hr ($9.00 promo to 2026-12-14) — roughly
$54–66 for a 6-hour run. Overkill for a 7–9 B adapter; it exists for larger models.

### 11.3 Vast.ai — rent the GPU by the hour

Live marketplace, 1 GPU, `verification` not `deverified`, host reliability ≥ 0.98,
sampled on 2026-11-08. "Bid" = interruptible; on-demand = fixed.

| GPU | VRAM | On-demand min / median | Bid min / median | 45 M-token run (bid median) |
| --- | --- | --- | --- | --- |
| RTX 3090 | 24 GB | $0.105 / $0.218 | $0.093 / $0.160 | ~10.4 h → **$1.67** |
| RTX 4090 | 24 GB | $0.301 / $0.469 | $0.187 / $0.360 | ~6.0 h → **$2.14** |
| RTX 5090 | 32 GB | $0.456 / $0.744 | $0.238 / $0.507 | ~4.8 h → **$2.44** |
| RTX A6000 | 48 GB | $0.376 / $0.457 | $0.107 / $0.333 | ~7.4 h → **$2.45** |

Same day, earlier pass, for the two cards not re-sampled above: A100 PCIE 40 GB bid
$0.148–0.200, L40S 45 GB bid $0.333–0.400. Prices move by ~10–20 % between passes.

With images out of scope, **24 GB is enough**: 8 B QLoRA at 4 K fits comfortably and
even 8–16 K sequences fit. The 48 GB rows only matter for 16–32 K training samples or
for serving with an unquantized KV cache.

Run time is an **assumption**, not a measurement: 1.2–3.5 K tokens/s effective for
QLoRA on these cards at 4 K sequence length. Add disk (~$0.10–0.25 per 50 GB per day)
and bandwidth (offers quote ~$0.003/GB up, ~$0.002/GB down). The same box can then
serve the model for ~$2.50–5.25/day at 24/7 — cheaper than a dedicated endpoint, at
the price of reliability risk.

Cheapest reliable combinations that fit this workload:

| Need | Pick | Cost |
| --- | --- | --- |
| Iterate on prompt/data without renting anything | the existing 2×16 GB box | ~$0.27 electricity per 6 h |
| One clean adapter, zero ops | Together Qwen3.5 9B or Llama 3.1 8B SFT, then download weights | $15.30 |
| Cheapest possible, tolerate restart | Vast A100 40 GB or RTX 3090 bid, checkpoint every 30 min | ~$0.71–1.70 |
| Long samples (16–32 K), no local VRAM | Vast A6000 48 GB bid | ~$2.45 |
| Native 128 K without chunk mode | Llama 3.1 8B (131 072 ctx) served locally | $0 marginal |
| Serving after training | local GGUF (§3), not a rented endpoint | $0 marginal |

### 11.4 Decision rule

1. **Local first.** The 2×16 GB box is already paid for; use it for P0–P2 and every
   data-format experiment. 45 M tokens at ~1.2 K tokens/s is ~10 h of wall clock that
   costs nothing but electricity.
2. **Rent only for throughput or VRAM.** A 48 GB card buys sequence length the local
   box cannot hold (16–32 K training samples, or an unquantized KV cache). Bid pricing
   on an A6000 is the cheapest way to touch 48 GB; for the 4 K text workload a 24 GB
   3090/4090 is already enough.
3. **Buy the managed run when the data is final.** Together's per-token price means
   no host hunting, no spot interruption, no CUDA stack, and a refund if the job
   fails. $15 for the full adapter is less than an hour of human time spent fixing a
   rented box.
4. **Never rent to serve.** Local GGUF with quantized KV cache handles 128 K at $0
   marginal; Together dedicated inference is $5.49/GPU/hr (H100) — $132/day.

### 11.5 Guardrails

- **Spot/bid interrupts.** An interrupted instance goes to `stopped`; disk keeps
  billing. Checkpoint to a volume every 30 min, or use on-demand for the final run.
- **Minimum charges.** Together: $4.00 per job. Do not split one dataset into five
  jobs to "test" — that is $20 for $5 of tokens.
- **Endpoint creep.** A deployed model bills per minute while idle. Download the
  weights instead, or delete the endpoint the same day.
- **Unverified hosts.** Filter `verification` ≠ `deverified` and reliability ≥ 0.98;
  the $0.09/hr outliers are often unusable for a multi-hour run.
- **Data transfer.** Uploading a 20 GB dataset costs bandwidth *and* time; stage data
  via a cheap volume, not a fresh copy per instance.
- **Set a hard cap.** Decide the ceiling per phase (P1 $5, P2 $25, P3 $10) and stop at
  it; the numbers above are small enough that a runaway loop, not a price, is what
  burns budget.

### 11.6 Observed account state (2026-11-08)

Both consoles are reachable from the browser with the existing sessions and were used
read-only: Together shows no fine-tuning jobs and no post-training sessions (credit
banner present); Vast shows a $0.00 balance. Nothing was launched or purchased.

---

## 12. Field notes — published recipes and data

Collected 2026-11-08 from the Saiga project (code + configs + dataset cards) and from
Habr write-ups by teams who ran this class of job. Numbers are the sources' own.

### 12.1 Saiga 8B SFT — a real, runnable Russian config

`github.com/IlyaGusev/saiga` (`src/train_unsloth.py`, `src/dataset.py`,
`configs/models/saiga_llama3_8b_sft_m11.json`, `configs/datasets/sft_d7.json`):

- QLoRA (`load_in_4bit`), Unsloth `FastLanguageModel`, bf16, `adamw_8bit`.
- r=32, alpha=16, dropout 0, targets `q,k,v,o,gate,up,down`, `modules_to_save ["lm_head"]`.
- batch 1 × grad-accum 128, lr 5e-5 cosine, warmup 8, 2 epochs, eval/save every 8 steps,
  `load_best_model_at_end`, weight_decay 0.05, max_grad_norm 1.0, `max_seq_length 8192`.
- `only_target_loss: true` — system/user tokens are labelled `-100`, loss only on assistant
  turns (message-by-message tokenisation, hard truncation at the length limit).
- Dataset pipeline (`scripts/compose_sft_dataset.py`): drop `is_bad_by_regex`, keep
  `opus_score >= 8`, dedupe by mmh3 hash of the message list, 97/3 train/val split by hash.
- Model family in use: `saiga_llama3_8b` (Llama-3 8B base), `saiga_gemma3_12b`,
  `saiga_nemo_12b`, `saiga_yandexgpt_8b` — all with GGUF exports.

### 12.2 Habr: budget-constrained Russian SFT (~$330 / ₽30 k, 30 k pairs)

"Как за 30 000р дообучить модель…" — Qwen3.5-27B, QLoRA r=64 alpha=128, Unsloth,
ShareGPT, 95/5 split, 6 h on a rented H200 at ~$3.80/h:

- Budget split: ~$310 data generation (batch APIs: 20 k pairs from one frontier model,
  10 k from another) + ~$23 GPU. **Data, not compute, is the cost.**
- Corpus building followed CRAFT (ACL 2025): public material as seeds → generate pairs.
- Filtering kept minimal: Jaccard > 0.85 dedupe removed 0.05 %; no LLM-as-filter because
  the filter would be weaker than the generator.
- Newer architecture beat a bigger one: 27B (newer) scored 3.21 vs 32B (older) 2.69 —
  with 3× less GPU time. Training loss did not predict benchmark quality.
- Caveat worth copying: they compare to a frontier model within 0.01 — call it parity,
  not a win.

### 12.3 Habr: MTS on minimal resources (2 GPUs)

- Data strategy: ready datasets (HF, translated) + synthetic generation from own material
  - a small hand-made set (80 captions was enough to move the needle).
- **Warning about translated corpora:** machine-translated datasets are often bad
  (they saw Python code "translated" into Russian syntax). Verify adequacy or filter.
- 8-bit LoRA trained faster in memory but **degraded grammar** and slowed training;
  fp16 LoRA was better.
- Hyperparameter tuning alone gave little; **LoRA + prefix tuning** was the step change,
  and **DPO on top gave +9–13 %**.
- Best checkpoint was often mid-epoch, not at epoch end.
- Evaluation: anonymised GPT-4o judge with judge ≠ reference model; human side-by-side
  remains the gold standard; never train on the public test sets you report on.

### 12.4 Habr: Yandex document-level LLM translator

- Why paragraph-level, not sentence-level: deixis, ellipsis and lexical cohesion break
  when sentences are translated in isolation; ~1 k-token blocks capture most of the
  needed context.
- Prompt-only LLM translation is fluent but under-translates (drops blocks) and
  over-translates (invents text) — task tuning is required for meaning fidelity.
- Full fine-tuning **adopts the dataset's flaws** (translationese); PEFT (LoRA / P-Tuning)
  beat both prompt engineering and full FT.
- Synthetic data recipes: document-level back-translation (smooth, consistent lexicon),
  multi-sentence resampling (robust to long inputs, fewer hallucinations), auto-aligned
  paragraph translations (noisy, needs filtering).
- **Fluency repair:** general LLM paraphrases the literal translation, yielding
  `(source, good, bad)` triplets — the same shape DPO needs.
- They then replaced plain DPO with **CPO** (contrastive preference optimisation on raw
  model probabilities) because DPO was unstable; peak quality unchanged, variance gone.
- **Curriculum on the alignment stage:** large sentence-triplet corpus first, document
  triplets only in the final phase — mixing them 1:1 is equivalent to training on
  sentences, because sentence data outnumbers document data by an order of magnitude.
- Reporting discipline: human MQM, major errors per segment — YandexGPT **0.56** vs the
  human reference **0.50**, i.e. the honest claim is "close to human", not "better".

### 12.5 Habr: low-resource bidirectional translator (Kabardian → RU)

61 M-parameter MarianMT, one model for both directions (direction token `>>kbd<<` /
`>>ru<<`), 6 h on one rented RTX 4090 for under $10, int8 ONNX = 80 MB on an iPhone.
chrF 57.4 (ru→kbd) / 50.2 (kbd→ru), v2 60.0 / 51.5.

Most of the value is in **corpus hygiene**, which applies directly to teacher-generated
pairs:

- Synthetic-side filters (all cheap regex/statistics, no LLM): identical text ("no
  translation"), near-copy (5-gram Jaccard ≥ 0.5 vs the real side), truncated
  translation (word ratio < 0.4), and repetition loops (an n-gram repeated 3× that the
  real side does not have). On 620,952 pairs this removed 6,904 (1.24 %).
- A character-n-gram language classifier (precision 0.999) removed 860 pairs that were
  the wrong language.
- **Test-leakage check first**: 78 % of their available test pairs already appeared in
  training, so they evaluated on FLORES-200 with 50 hand-checked sentences instead.
- **Splitting bug worth copying into our pipeline:** sentence-level splitting silently
  dropped years ("В 1 965 году…" → "гъэм…"), so the pairs taught the model to delete
  dates. 2,387 pairs were repaired, 1,285 discarded. Our chunker splits by
  paragraph → sentence → line, so add a post-split check that numbers, dates, bracketed
  notes and dialogue dashes survive.
- Method discipline: write the expected result before each run, then look at samples
  before trusting the number.

### 12.6 Habr: 16 GB constraint and theory

- 8B model at fp16 needs 24–27 GB just for inference; full FT needs 84–128 GB. That is
  the whole argument for QLoRA on a 16 GB card (NF4 + double quantisation).
- On unified-memory 16 GB machines the ceiling is ~1.5 B parameters for MPS-fp16 LoRA,
  while 4-bit QLoRA reaches 3 B at 4 k context with +109 MB going 1 k→4 k.
- 4-bit quantisation did not hurt convergence (val loss 0.462 fp16 vs 0.478 4-bit).
- Practical flag from that work: `completion_only_loss=True` in TRL's `SFTTrainer`
  (the same idea as Saiga's `only_target_loss`).

### 12.7 What this changes here

- §6 recipe now carries the Saiga hyperparameters (lr 5e-5, 2 epochs, r32/a16, 8 K,
  target-only loss, lm_head saved).
- §5.1 gained the public RU corpora; §5.2 gained seed→generate and triplet recipes.
- **Direction rule for pairs:** real Russian text always on the *target* side; machine
  output only ever as the *input*. Machine errors in the source are survivable, in the
  label they become the norm (Kabardian case: 4× data with zero new human pairs).
- **Post-split guard:** after our chunker splits a chapter, assert that numbers, dates,
  bracketed notes and dialogue dashes survive on both sides. The Kabardian run lost years
  this way and taught the model to delete dates.
- **Preference tuning:** plain DPO needs ~160 GB for 7B at 2 k context (§12.3) — use CPO
  (Yandex's fix for DPO instability) or ORPO/CPO-style single-model variants, or rent for
  that one step. Never train preference pairs on a model that still fails §7 gates.
- **Evaluation:** count MQM-style major errors per segment and use a blinded judge; BLEU
  and chrF reward literal translation, which is the opposite of the literary goal.
