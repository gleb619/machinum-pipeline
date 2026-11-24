# SFT — Russian model and dataset landscape

> Part of [the SFT guide](../sft-model.md).

## Field notes (continued)

### 12.8 Russian model and dataset landscape (verified by API)

Checked on Hugging Face, 2026-11-08 — parameters, context and licence read from the
model metadata/config, not from blog text:

| Model | Params | Native ctx | Licence | Why it matters here |
| --- | --- | --- | --- | --- |
| `Vikhrmodels/Vikhr-Nemo-12B-Instruct-R-21-09-24` | 12.2 B | 1 024 000 | Apache-2.0 | strongest RU-tuned big-context option; GGUF quants exist |
| `Vikhrmodels/QVikhr-3-8B-Instruction` | 8.2 B | 40 960 | Apache-2.0 | Qwen3-based, 8 B class, permissive |
| `yandex/YandexGPT-5-Lite-8B-instruct` | 8.0 B | 32 768 | other | vendor RU model; also `-pretrain` checkpoint for continued pretraining |
| `ai-sage/GigaChat3.1-10B-A1.8B` | 11.5 B total / 1.8 B active (MoE) | 262 144 | MIT | MoE → cheapest inference per token, long ctx, GGUF available |
| `IlyaGusev/saiga_llama3_8b` | 8.0 B | **8 192** | other | the most-downloaded RU 8 B (415 k), but only an 8 K window |

Consequence for §2: if native 128 K stays a requirement, the RU-tuned field is
`Vikhr-Nemo-12B` (1 M, Apache-2.0) or `GigaChat3.1-10B-A1.8B` (262 K, MIT); plain
`Llama 3.1 8B` remains the cheapest 128 K base and needs the adapter to supply the
Russian behaviour. Saiga is a great recipe source but not a long-context base.

Verified RU datasets beyond §5.1: `Helsinki-NLP/opus-100` (en-ru subset),
`wmt/wmt19` (ru-en), `Den4ikAI/russian_instructions` + `russian_instructions_2`,
`Den4ikAI/russian_dialogues`, `Den4ikAI/russian_code_qa`.

**Two cautions from this crawl:**

- **LLM search answers invent repo ids.** An AI summary recommended
  `IlyaGusev/ru_turbofly` and `Den4ikAI/ru_instructions`; both return 401 (do not
  exist). The real ones are `ru_turbo_alpaca` / `ru_turbo_saiga` and
  `Den4ikAI/russian_instructions`. Always resolve a dataset id through the API before
  quoting it.
- **Generic hyperparameter tables disagree with real configs.** The same AI answer gave
  r=32–64, alpha=2r, lr 2e-4…3e-4, 2–3 epochs. The published Saiga run (§12.1) uses
  r=32, alpha=16, **lr 5e-5**, 2 epochs. Treat blog/AI ranges as a search space; the
  shipped config of a working model is the evidence.

### 12.9 Repos, collections and vendor models (verified)

Every entry below was resolved through the GitHub / Hugging Face APIs on 2026-11-08;
star counts and sizes are as returned.

#### Reusable code and configs

| Repo | What is inside | Use |
| --- | --- | --- |
| `github.com/IlyaGusev/saiga` (56★, Python) | Unsloth + transformers trainers, `configs/datasets/*.json`, `configs/models/*.json`, dataset composer with score filtering | the config source for §6 |
| `github.com/IlyaGusev/rulm` (466★, notebooks) | language-model pretraining + instruction tuning experiments, RuTurboAlpaca origins | pretraining/continued-pretraining recipes |
| `github.com/Koziev/NLP_Datasets` (393★, C#) | Russian NLP corpora and augmentation tooling | extra RU text material, not SFT triples |
| `github.com/PavelKoff2025/doobuchenie-fine-tuning-open-llm` (0★, Python) | a tutorial scaffold: data pipeline accepting `.json`/`.jsonl`, instruction-output and prompt-completion formats | a checklist, not a dependency |

Frameworks named by every source, in the order they are worth trying: **Unsloth** (speed on
one GPU), **Axolotl** (YAML configs, multi-GPU), **LLaMA-Factory** (UI + broad model support).

#### Collections

- `stukenov/ekitil-bilingual-kazakh-russian-language-models` — 7 items: Qwen3-based
  bilingual KK-RU bases at 123 M / 300 M / 600 M, a 64 k BPE vocabulary
  (`ekitil-vocab-bpe-64k-kkru-v1`), plus tokenized, annotated-KK and parallel KK-RU
  corpora. The template for "small bilingual SLM with its own tokenizer" — useful as a
  cheap pilot before touching a 7-9 B model, not as a production base.
- `opendev/russian-models` — 11 items, mostly dated (`yandex/yalm-100b`,
  `sambanovasystems/SambaLingo-Russian-*`, `CohereLabs/aya-23-8B/35B`, llava). Treat as
  historical, not as a shortlist.

#### Vendor weights now open

- `yandex/AliceAI-Foundation-80B-A3B-Base` — 81.3 B total / 3 B active MoE, 262 144 ctx,
  48 layers, 2 KV heads, **Apache-2.0**, trained from scratch (announced on Habr
  2026-09-21). Too large for a 16 GB card (Q4 ≈ 45 GB) and it is a *base* model, so it is
  a candidate teacher via API, not a local student. Yandex also published
  `yandex/AliceAI-T5-35B-A0.6B` and the ru factuality benchmarks `yandex/WikiWebFacts`
  (1 K–10 K QA) and `yandex/HardMultiQA` (100–1 K QA).
- `yandex/YandexGPT-5-Lite-8B-instruct` + `-pretrain` (+ GGUF) — the 8 B tier; the
  `-pretrain` checkpoint is the interesting one for continued pretraining on book text.
- `t-tech/T-Wix` — Russian hybrid-reasoning SFT set (~500 k samples per the paper; the
  card declares 100 M–1 B rows), ru+en.

Note on HF search: `yandex/yambda` ("Yambda-5B", 1 B–10 B rows, 21 k downloads) is a
recommender-systems interaction dataset, **not** text SFT — it keeps surfacing in
"yandex dataset" searches and is irrelevant here.

### 12.10 Habr: TorchTune 7B full FT, and why 6 k pairs was called thin

`habr.com/ru/articles/810473/` (efreelancer, 2024-04-26) — a Russian "toxification" model
whose purpose was to mass-generate synthetic detox training data:

- **Full fine-tuning**, not LoRA: TorchTune `full_finetune_single_device` with the
  `llama2/7B_full_low_memory` recipe, Llama-2-7b, 3 epochs, batch 10, **~3 h on an RTX 4090**.
- Data: `evilfreelancer/toxicator-ru` built from `russe_detox_2022` (~6 k rows) — for each row
  they kept the single neutral variant with the smallest Levenshtein distance and emitted
  Alpaca triples (`instruction`/`input`/`output`), loaded through `instruct_dataset` with
  `train_on_input: True`.
- **No lr, no seq length in the article**; no benchmark either — 100 hand-inspected samples
  were the entire evaluation.
- Failure mode worth knowing: on some inputs the tuned model **returns the input unchanged**.
  That is the same class as our "chatter / unrequested edits" failures — SFT on a narrow
  transformation teaches the identity shortcut, and the model must be pushed off it with
  contrastive examples.
- TorchTune (0.1.1) limits: one dataset at a time (no mixing), no custom model/dataset
  classes, and it writes tuned weights **into the download directory**, so files must be
  renamed before publishing, e.g. `hf_model_0001_2.pt` → `pytorch_model-00001-of-00002.bin`.

Reading for our plan: 7B full FT in 3 GPU-hours is real — but on a 24 GB RTX 4090, not on
16 GB, and with no reported lr to copy. Use it as the "full FT is affordable at 24 GB"
data point, and take the identity-shortcut warning seriously.

### 12.11 Habr / OTUS: the numbers behind the VRAM advice

`habr.com/ru/companies/otus/articles/1026700/` — a 2026 translation of a practical guide.
The parts that matter, verbatim figures:

- **VRAM:** full FT 7B needs 48 GB+; LoRA 16–24 GB; QLoRA 8–12 GB; 8B QLoRA fits **<10 GB at
  seq ≤512, batch 1** with gradient checkpointing; 13B needs 16 GB+ even with QLoRA.
  Memory math: 2 B/param bf16 (7B ≈ 14 GB weights) + ~8 B/param AdamW state + gradient buffers.
- **Time:** 5 000 examples × 3 epochs at seq 2048 — 1–2 h on a 4090, 2–4 h on a 4070 Ti.
- **Dataset size:** 500–1 000 examples already gives gains for formatting/classification;
  3 000–10 000 for instruction following or domain adaptation; beyond 10 000 returns diminish.
  Below 200–300 examples fine-tuning is overkill.
- **Pipeline:** SHA-256 dedupe on instruction+response, drop responses outside 50–4 000 chars,
  `val_ratio=0.1`, fixed seed.
- **Config named:** `unsloth/Meta-Llama-3.1-8B-Instruct-bnb-4bit`, `max_seq_length=2048`,
  `r=16, lora_alpha=32, lora_dropout=0.05` on all seven projections, `use_gradient_checkpointing="unsloth"`,
  batch 4 × accum 4, `warmup_steps=50`, 3 epochs, lr 2e-4, `paged_adamw_8bit`, cosine,
  `packing=True`, `load_best_model_at_end` on `eval_loss`, torch 2.5.1 / transformers 4.48 /
  trl 0.14 / bitsandbytes 0.45.
- **Rank guidance:** 8 for format/style, 16–32 for moderate domain shift, 64 for new knowledge.
  **Epochs:** 1–3 above 5 000 examples, 3–5 below 1 000.
- **Pitfalls:** label leakage from answer-in-input; mixed Markdown/plain formatting teaching
  noise; loss not converging → lr too high or a broken chat template; catastrophic forgetting
  → cut epochs/lr/rank and mix 5–10 % general instruction data; OOM → batch first, then
  gradient accumulation, then seq length or rank.
- **Export:** merge in bf16 (`save_pretrained_merged`, `merged_16bit`), then
  `save_pretrained_gguf("q4_k_m")`; 8B sizes 4.9 / 5.7 / 8.5 GB for Q4_K_M / Q5_K_M / Q8_0.

### 12.12 Habr / Cloud.ru: the synthetic-data ceiling

`habr.com/ru/companies/cloud_ru/articles/875588/` — an analytics column, **no training run**
and no hyperparameters; it is cited here only for its argument:

- Web text for pretraining is treated as a spent resource; "more of the same" is not a lever.
- Augmentation stays tethered to real data; synthetic generation does not, and models cannot
  detect their own errors → documented model collapse (Nature s41586-024-07566-y).
- Synthetic data worked where synthesis was a **single controlled iteration** (protein
  folding); iterating synthesis on synthesis degrades.

Consequence for §5.2: generate teacher pairs **once**, from real source text, keep the real
targets (ficbook / librusec / opus-100) as anchors, and never train on pairs produced by a
model that was itself trained on model-produced pairs.

### 12.13 Sources

- Saiga training code and configs — github.com/IlyaGusev/saiga (`src/train_unsloth.py`,
  `src/dataset.py`, `configs/models/saiga_llama3_8b_sft_m11.json`, `configs/datasets/sft_d7.json`).
- Saiga models and dataset cards — huggingface.co/IlyaGusev (`saiga_llama3_8b`,
  `saiga_gemma3_12b`, `saiga_nemo_12b`; `saiga_scored`, `ficbook`, `librusec_full`, `gazeta`).
- "Как дообучать локальные LLM в 2026 году" — habr.com/ru/companies/otus/articles/1026700/
- "Квантизация больших языковых моделей: FP32, BF16, INT8, NF4 и QLoRA" — habr.com/ru/articles/1035626/
- "Как за 30 000р дообучить модель…" — habr.com/ru/articles/1026516/
- "Поиск данных, прокачанная тренировка и судейская оценка" (МТС) — habr.com/ru/companies/ru_mts/articles/844430/
- "Как мы создавали новый LLM-переводчик Яндекса" — habr.com/ru/companies/yandex/articles/884416/
- "Кабардинский переводчик, часть 2" — habr.com/ru/articles/1090776/
- "Дообучение модели токсичности на TorchTune" — habr.com/ru/articles/810473/
- "Данные для обучения моделей иссякли. Что будет дальше?" — habr.com/ru/companies/cloud_ru/articles/875588/
- "Как дообучать локальные LLM в 2026 году" — habr.com/ru/companies/otus/articles/1026700/
- "Открываем AliceAI-Foundation-80B-A3B-Base" — habr.com/ru/companies/yandex/articles/1083300/
- "PyTorch MPS против Apple MLX: дообучение на 16 ГБ" — habr.com/ru/companies/otus/articles/1090656/
- Model/dataset metadata (params, context, licence) — huggingface.co/api/models, huggingface.co/api/datasets

---
