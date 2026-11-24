# SFT — deep dives

> Part of [the SFT guide](../sft-model.md).

## 15. Deep dives — the papers that answer the open questions

### 15.1 A published template for exactly this job: EN→RO literary translation (arXiv 2509.07829)

The closest published analogue to this project (fables rather than novels, but the same
shape). Four stages, in their order:

1. **Benchmark 13 systems on a small judged sample** — GPT-o3, GPT-4.1, Gemini, Grok, DeepL,
   EuroLLM-9B, Qwen3-14B, Gemma-3-12B/4B/1B. GPT-o3 won the 5-dimension rubric (4.92/5).
2. **Buy references once, not data forever** — 15 000 English fables translated **once** by
   the best system → a seed set, split 12 000 / 1 500 / 1 500.
3. **LoRA-tune 1B, 4B and 12B on that seed** — LoRA on q/k/v/o + gate/up/down, **r 32, alpha 32,
   dropout 0.05**, adapters merged at inference, loss masked to the target language only,
   AdamW + cosine, early stopping on held-out val loss. Hardware: 1×L40S ~1 h (1B), 1×L40S
   2–3 h (4B), 1×H100 ~2 h (12B).
4. **Mass-translate with the tuned model** — 3 M fables, vLLM + FlashAttention-2, 8×H100
   **~31 h, ≈ $350**, against $13 500 for GPT-4.1, $24 300 for o3 and $270 000 for DeepL on
   the same volume.

Results: tuned Gemma-3-12B **4.83/5** against GPT-o3's 4.92, while the untuned Gemma-3-12B-it
scores 4.43 and the untuned 1B is unusable (2.02). 4B reaches 4.74, 1B only 3.75.

Findings that change how this project should be run:

- **BLEU is anti-correlated with quality here.** The 4B model beats the 12B on BLEU
  (0.1153 vs 0.0926), the *untuned* 4B beats the tuned 12B, and the distilled 1B has the
  highest BLEU of all at a lower rubric score. Judge with a rubric, not with BLEU.
- **Decode greedily (T=0) for corpus generation.** T=1.0 costs 0.2–0.3 rubric points, mostly
  in accuracy and cultural fit; a quantised 4B showed a BLEU collapse at T=0.2 that looked
  like a quality loss and was a decoding artefact.
- **Judge and reference must come from different families**, otherwise self-preference biases
  the score — the paper flags this in its own design.
- **Error modes to build gates for:** dropped details, literal phrasing, wrong gender/tense,
  and entity corruption (a species becoming a different animal). These are exactly the
  failures a literary translator must not make, and only a human spot-check on 40 items
  surfaced them.

Artifacts (verified): `klusai/tf2-1b`, `klusai/tf2-4b`, `klusai/tf2-12b` (+ `-gguf`),
`klusai/tf2-en-ro-15k`, `klusai/ds-tf1-en-3m`, code `github.com/klusai/tinyfabulist-tf2`
(★2, MIT). **`klusai/tf2-en-ro-3m` does not resolve (401)** — the 3 M-pair dataset is not
publicly downloadable, so the seed set is the reusable part.

### 15.2 Long-document consistency without 128 K of context

Two papers attack the same problem — a novel is longer than any window you can serve — and
both matter because they weaken the 128 K requirement in §1.

**Incremental decoding** (arXiv 2409.16539, WMT24 discourse-level literary track, zh→en):
prompt-only, no weight updates, no KV tricks. For each sentence the prompt carries the
previous n source/translation pairs *plus* style-related pairs retrieved by sentence and
keyword similarity from a datastore, then a one-line instruction. Gain over the same
SFT'd model without it: **+0.06 to +1.34 d-BLEU** across four test sets; the pipeline's real
gain (+3.0 s-BLEU / +3.56 d-BLEU) comes from continued pretraining and SFT, not decoding.

**Temp-LoRA** (arXiv 2401.11504): store context in *parameters* instead of the KV cache.
Generate in chunks with a bounded window, then train a temporary LoRA on
`(recent input → just-generated chunk)` and continue; the adapter is discarded at the end, so
base weights never change. Adapter: r 64, alpha 64, dropout 0.05, lr 5e-5, 2 epochs, bf16.
On GuoFeng novels (84 k–370 k tokens, zh→en and en→zh): PPL −24 % / −29 %, **BLEU +53 % /
+113 %**, COMET +6.1 / +5.6 points. Shrinking the window from 24 K to 4 K cost 3.4 % PPL but
saved **51 % memory and 60 % latency**; the adapter update costs ~1.7 s per chunk on an A800.
Code: `github.com/TemporaryLoRA/Temp-LoRA` (★128); weights and adapters not released.

Reading for this project:

- The 128 K requirement is a *serving* nicety, not a correctness requirement. A 4 K–8 K window
  plus previous-sentence context plus retrieved style pairs recovers most of what long context
  buys, and it runs on stock llama.cpp with no adapter training.
- Temp-LoRA is the stronger idea for **terminology and name consistency** — which is exactly
  what a translated novel needs — but it needs a custom serving loop (train → swap → continue)
  that stock runtimes don't provide, and its 18 GB figure is for 7B bf16. Treat it as a
  phase-2 experiment, not part of the first delivery.
- Both ideas compose with §13.10: constrain the output shape with a grammar, keep the window
  small, and feed consistency through the prompt.

### 15.3 Adapting a model to a low-resource language on one GPU (arXiv 2605.09015, LLiMba)

Qwen2.5-**3B-Instruct** → Sardinian, one RTX 4090. The most transferable full pipeline found
in this sweep:

- **Start from the instruct checkpoint, not the base.** Its instruction scaffold survives
  continued pretraining, so a small SFT pool re-anchors it; a base checkpoint would need a
  much larger SFT pool.
- **Do not touch the tokenizer** — vocab stays 151 936, no added tokens, and no fertility
  claims were needed.
- **Corpus:** 13.5 M tokens collected → **11.48 M** after dedup + language filter, from web
  (4.90 M), Wikipedia (2.58 M), CommonCrawl (1.77 M), translated books (2.01 M), period
  poetry with line breaks kept (0.18 M), bilingual text/lyrics (0.04 M). LID cannot detect a
  low-resource language, so the filter kept anything classified IT/ES/PT/CA and dropped only
  EN/DE/FR.
- **Replay = 21 % of the corpus** (2.44 M tokens of Italian/Spanish/Portuguese/Catalan
  Wikipedia), document-shuffled, **no language tag**.
- **Stage 1 — full-FT CPT:** bf16, FlashAttention 2, paged AdamW 8-bit, lr 5e-5 cosine,
  50 warmup, effective batch 16, **seq 4096, packing disabled** (cross-document attention
  leak degraded quality), grad checkpointing, 2 epochs. 22–23 GB peak, **5.5 h**.
- **Stage 2 — SFT:** 14 404 pairs (Capybara machine-translated with NLLB-200 3.3B at 10 517
  pairs, 2 020 translation pairs, 448 Claude-written + native-reviewed pairs upsampled ×5),
  completion-only loss, ChatML, 2 epochs. Five matched variants were compared; the shipped one
  is **rsLoRA r 256 / alpha 256, lr 2e-5**.
- **Result split:** CPT delivered **4–7× more of the total gain** than SFT; EN→SC BLEU went
  2.75 → 17.26 (CPT) → 28.47 (SFT). Full FT SFT (21.04) lost to every LoRA variant; plain
  LoRA r 64 got 23.60, rsLoRA r 128 25.33, DoRA r 256 23.00.
- **Loss and BLEU ordered the variants smoothly while behaviour differed categorically**
  (one variant leaked Chinese tokens) — evaluate with native-reader pairwise judgement and a
  held-out book-style PPL split, plus long unconstrained generation probes.

Transfer to 8B on 16 GB: the CPT stage becomes 4-bit QLoRA CPT (NF4 base ~5–6 GB + paged 8-bit
AdamW + gradient checkpointing) or one rented 48 GB day; keep `packing=False`, keep the 21 %
replay ratio as the anti-forgetting budget, keep completion-only loss, and expect the SFT
stage to be the cheap part.

### 15.4 Which Russian SFT mix is safe for a strict-format literary set

Read from the cards, with the filter rules that follow:

| Dataset | Verdict | Why, and the filter |
| --- | --- | --- |
| `Vikhrmodels/GrandMaster-PRO-MAX` | **mix, ≤10–15 %** | answers are native Russian (GPT-4-Turbo-1106, not translated) and prompt-deduped at cos 0.975, but the signature is CoT + Markdown (mean 720-token answers, "**Шаг 1**" headers). Keep only `answer_lang == "ru"` rows whose answer is plain prose |
| `t-tech/T-Wix` | conditional, small | reward-model-selected answers from DeepSeek-V3-0324 / Qwen3-235B; take `subset == "general"` only, drop `reasoning`/`long_context` and anything with LaTeX or numbered chains; it also contains English rows despite the "Russian SFT" framing |
| `d0rj/ru-instruct` | **do not mix** | fully machine-translated; system prompts push terse Q&A; residual artefacts ("How to say N in Arabic?") and a Python-snippet subset |
| `Vikhrmodels/Veles-2.5` | **do not mix** | translated OpenHermes-2.5, ~82 % via gpt-3.5, no filtering, no licence, ShareGPT `from`/`value` keys plus leftover English `original` fields |

Rule of thumb that follows: **the literary corpus stays ≥85 % of tokens**, instruction data is
the seasoning, everything is normalised to one chat template at tokenisation time, and the
merge is gated by measuring Markdown/bold-token rate and opening-phrase distribution before
and after.

### 15.5 Proofreading data: what exists and what has to be synthesised

The verified numbers are in §13.3. What matters for the design:

- **Volume is an illusion.** `melsmm`'s "1 M synthetic" plus `ready_30k` plus RuSpellGold plus
  the ai-forever benchmark overlap; distinct human sentences ≈ 30–35 k. Plan the proofreading
  task around ~30 k curated pairs plus synthetic corruption, not around a million.
- **Every set is whole-sentence pairs**, so the model learns to paraphrase. Minimal-edit
  behaviour needs span/edit labels (M2/ERRANT) or an explicit instruction contract
  ("change only what is wrong"), plus a **false-edit rate** metric next to F0.5.
- **There are no identity controls except melsmm's 50 k no-op rows.** Replicate that for
  literary text: pairs where the input is already correct and the right answer is the input.
  Without them, a model drifts toward editing everything — the same identity shortcut as
  §12.10, in reverse.
- **Nothing covers literary punctuation:** dialogue dashes, direct-speech quotes, ellipsis,
  vocatives, multi-voice paragraphing. This has to be synthesised with rules over literary
  dialogue and validated by an editor, with a punctuation-only metric.
- **Length is the hard gap:** the largest templated set stops at 19 tokens and the gold sets at
  ~30–40. Long-range agreement (case government across subordinate clauses) needs
  100–400-token paragraphs, which means mining edited manuscripts (§5.2), not downloading.

### 15.6 Sources for this section

`arxiv.org/abs/2509.07829` (EN→RO literary translation with open models) ·
`arxiv.org/abs/2409.16539` (incremental decoding, discourse-level) ·
`arxiv.org/abs/2401.11504` (Temp-LoRA) · `arxiv.org/abs/2605.09015` (LLiMba) ·
`arxiv.org/abs/2601.14277` (llama.cpp quantisation evaluation).
Datasets/models: `klusai/tf2-*`, `klusai/tf2-en-ro-15k`, `klusai/ds-tf1-en-3m`,
`github.com/klusai/tinyfabulist-tf2` · `lballore/llimba-3b-instruct`, `lballore/llimba-3b-instruct-cpt`,
`github.com/lballore/LLiMba` (★6) · the four SFT datasets and six GEC datasets named in
§13.1 and §13.3.
