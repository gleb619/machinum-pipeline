# SFT — training recipe, gates, wiring, phasing

> Part of [the SFT guide](../sft-model.md).

## 6. Training recipe (QLoRA, single 16 GB card)

```text
base        Llama 3.1 8B-Instruct (native 128 K) or Qwen3.5-9B (bnb-4bit)
method      QLoRA + gradient checkpointing (unsloth), bf16, adamw_8bit
r / alpha   32 / 16, dropout 0, all 7 projections + modules_to_save ["lm_head"]
batch       1 per device × grad-accum 128 (effective 128)
lr          5e-5 cosine, warmup 8, weight_decay 0.05, max_grad_norm 1.0
epochs      2, eval + save every 8 steps, load_best_model_at_end
max_seq     8192
loss        mask system+user, train on the reply only
            (Saiga: only_target_loss; TRL: completion_only_loss=True)
loader      FastLanguageModel; formatting fn → `text` field;
            TRL `max_length` (older: `max_seq_length`)
split       97/3 by content hash, duplicates removed by hash
```

These are not invented defaults: they are the published config of the Saiga 8B SFT
run (`configs/models/saiga_llama3_8b_sft_m11.json`, §12). Two deviations from the
usual blog advice are deliberate:

- **lr 5e-5, not 1e-4…2e-4.** On a few thousand literary samples the higher rate
  overfits inside one epoch; 5e-5 with 2 epochs and best-checkpoint selection is the
  published Russian SFT setting.
- **r = 32, alpha = 16.** Saiga uses alpha = r/2; the common convention is alpha = 2r.
  Either scales, but pick one and keep it stable across runs, otherwise the effective
  learning rate on the adapter changes between experiments.

Notes that bite:

- Text-only means `FastLanguageModel` for every candidate — no collator for images, no
  `FastVisionModel` path, no projector in the artifact.
- Saving `lm_head` in `modules_to_save` matters when the tokenizer is extended or the
  output vocabulary distribution shifts (RU text after an English-centric base).
- One epoch is often enough and the best checkpoint is frequently *mid*-epoch, so
  evaluate every few steps and keep the best instead of the last (MTS hit this; §12).
- Merge the adapter into 16-bit weights, then quantize to GGUF `Q5_K_M`/`Q6_K`;
  ship the tokenizer and chat template unchanged.
- Keep the base model's license terms with the artifact (they apply to the
  adapter and to merged weights).

### 6.1 Where published settings disagree — and how to reconcile them

Two credible sources, two different configurations:

| Source | r / alpha | lr | epochs | batch | seq |
| --- | --- | --- | --- | --- | --- |
| Saiga 8B SFT (real run, §12.1) | 32 / 16 | 5e-5 | 2 | 1 × 128 | 8192 |
| OTUS / Unsloth guide (§12.11) | 16 / 32 | 2e-4 | 3 | 4 × 4 | 2048 |
| torchtune `8B_qlora_single_device` (§13.6) | 8 / 16 | 3e-4 | 1 | 2 | model max |

A fourth run sits outside the table because it reports no learning rate: a Qwen3-8B QLoRA
on one RTX 4090 (`unsloth/Qwen3-8B-unsloth-bnb-4bit`, `max_seq_length=128000`) used
r 32 / alpha 64 on all seven projections, batch 4 × accum 2, 5 epochs, `auto_find_batch_size`,
bf16, `save_strategy="best"` on METEOR, seven full runs of **29 min–1 h 22 min** each
(§14.3). Its DoRA arms ran 2–2.7× slower and, crucially, **DoRA adapters could not be
converted to GGUF** — for a project whose artifact is a GGUF, plain LoRA is the only
option, whatever the quality delta.

They are not as far apart as they look. `alpha / r` is an effective multiplier on the
adapter's update, so Saiga runs at 0.5× and the guide at 2× — a 4× spread that mirrors the
4× spread in their learning rates. Practical reading:

- Pick **r from the task**, not from a blog: 8 for style/format, 16–32 for moderate domain
  shift, 64 only for substantial new knowledge.
- Then set lr by the multiplier you want: with `alpha = r` or `alpha = 2r`, lr 1e-4…2e-4 is
  the usual band; with `alpha = r/2` (Saiga), expect ~5e-5.
- Sweep lr on 10 % of the data for one epoch over {1e-4, 2e-4, 3e-4} and keep the winner —
  this costs minutes and settles the argument faster than either source.

Three guardrails both sources agree on, stated with their own numbers:

- **Below ~200–300 quality examples, do not fine-tune** — a prompt or RAG beats it, and the
  model memorises instead of generalising (the TorchTune run at ~6 k pairs still called its
  dataset thin, §12.10).
- **Mix 5–10 % general instruction data** (`ru_turbo_alpaca`, `saiga_scored`) into the SFT
  set to limit catastrophic forgetting of general Russian.
- **Sequence length, not parameter count, is what breaks 16 GB.** 8B QLoRA fits under ~10 GB
  only at `seq ≤ 512`; at 4096–8192 budget VRAM accordingly and cut batch before cutting seq.

---

## 7. Acceptance gates

Run these before the model is allowed into a pipeline. Each maps to existing code:

| Gate | Implementation |
| --- | --- |
| parse rate 100% | `parseStructuredReply` / `extract*Entries` on the held-out set, first attempt |
| id contiguity | contiguous `1..N`, no duplicates, no missing ids |
| line/paragraph parity | `lintLineParity` (EN vs RU) via `lintLineParity` (see `samples/sample2-practical/lint-parity.ts`) |
| glossary schema | JSON array, field order, closed `references`, empty-array instead of null |
| `<terms>` block | exactly one per translation, valid JSON, `[]` when nothing new |
| no chatter | zero fences, zero `thinking` blocks, zero preamble lines |
| no silent truncation | `contextWindow.applied` shows no shrink strategy fired at the configured chunk size |
| end-to-end | `pnpm test:gpu` green with the local model; sample2-practical runner parity clean |

Prompts, temperature and chunk size must be frozen during evaluation — changing
them changes the distribution.

Two gates are cheaper to satisfy than to train away: structure loss and schema drift can be
removed by constrained decoding (GBNF in llama.cpp, structured outputs in vLLM — §13.10),
leaving SFT to fix semantics and style. Measure the gates with the grammar off as well, so
you know whether the adapter or the grammar is doing the work.

---

## 8. Wiring the model into `mt` (config only)

```jsonc
// mt.json (or mt.local.json)
{
  "settings": {
    "llm.tool": "ollama",              // or a custom gate
    "llm.model": "local-novel-8b",
    "llm.baseUrl": "http://127.0.0.1:11434/v1",
    "llm.temperature": 0,
    "llm.maxTokens": 4096
  }
}
```

- Context window: `MODEL_CONTEXT_LIMITS` matches `qwen*` at 128 K already; for a
  custom name register it explicitly —
  `MT_CONTEXT_LIMITS='{"local-novel-8b":131072}'` (or `context.limits` in `mt.json`).
- Sanity check: `pnpm run check-llm` in `samples/sample2-practical` reports
  backend, URL, server health and whether the model exists; `mt info` shows the
  resolved config.
- Serving: any OpenAI-compatible endpoint works. For GGUF, `llama-server` with
  `-c 131072 -ngl 99 -fa -ctk q8_0 -ctv q4_0`. No projector argument: the artifact is
  text-only.
  Keep `temperature` at 0–0.3 for format tasks.

---

## 9. Pitfalls

1. **Prompt drift.** Any edit to `packages/tools/prompts/*.md` invalidates the
   adapter. Store the prompt-block hash with the dataset and retrain on change.
2. **Mode imbalance.** Training mostly on XML makes the model emit tags in
   `plain` mode. Keep the mode proportions of production traffic.
3. **Contamination.** Never train on the chapters you intend to process; keep a
   held-out book.
4. **Over-aggressive editing.** Without "no-op" negatives the model rewrites
   style; with them it also learns when to return the input untouched.
5. **Long-context rot.** Beyond ~32 K the model's compliance drops faster than
   its perplexity suggests; prefer `chunkMode: 'auto'` and keep the budget
   conservative (`reserve`, `outputReserve`).
6. **4-bit merge artifacts.** Always merge to 16-bit before quantizing; quantizing
   the QLoRA shards directly loses quality.
7. **RU fluency collapse.** Mix 20–30% general translation samples into the
   dataset if the corpus is small.

---

## 10. Phasing

| Phase | Work | Exit criterion |
| --- | --- | --- |
| P0 | Enable `MT_TRANSLATE_PROMPT_LOG`, run sample2-practical end-to-end against a teacher model, keep run artifacts | ≥2 K clean triples |
| P1 | Smoke adapter (1–2 K samples), gates §7 on held-out | parse rate ≥98%, parity clean |
| P2 | Full adapter (10–20 K samples), mode-balanced | all gates green, retries ≈0 |
| P3 | Merge → GGUF → serve → `pnpm test:gpu` + sample2-practical parity | end-to-end book run, no fallbacks |
| P4 | Refresh loop keyed to prompt-block hash | retrain when prompts change |

---
