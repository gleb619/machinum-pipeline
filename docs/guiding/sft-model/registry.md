# SFT — link registry

> Part of [the SFT guide](../sft-model.md).

## 13. Link registry (verified 2026-11-08)

Everything here was resolved through an API, not copied from a summary. Row counts come
from `datasets-server.huggingface.co/info`; stars from the GitHub API; paper titles from
the arXiv API. Where a number could not be read, it says "not exposed" — that is a fact
about the dataset (script-based, no parquet), not a reason to guess.

### 13.1 Russian instruction / SFT datasets

| Dataset | Rows | Licence | What it is, and the caveat |
| --- | --- | --- | --- |
| `Vikhrmodels/GrandMaster-PRO-MAX` | 155 113 (151 822 train / 3 291 test) | Apache-2.0 | answers generated from scratch by GPT-4-Turbo-1106, **not** translated — the best-quality native RU SFT set of the ones checked |
| `d0rj/ru-instruct` | 753 650 | Apache-2.0 | large synthetic/translated instruction mix; volume, not curation |
| `Den4ikAI/russian_instructions` | 52 930 | MIT | compact general RU instruction set |
| `t-tech/T-Wix` | ~500 k samples (card declares 100 M–1 B rows) | see card | hybrid-reasoning SFT, ru+en |
| `Vikhrmodels/Veles-2.5` | not exposed | see card | OpenHermes-2.5 **translated** into Russian with GPT-3.5/4 → translationese risk |
| `IlyaGusev/ru_turbo_saiga` / `ru_turbo_alpaca` / `ru_sharegpt_cleaned` | not exposed | CC-BY-4.0 | the Saiga instruction lineage; small but clean |
| `nextdppr/russian-medical-100m` | not exposed (card claims 100 M pairs) | Apache-2.0 | medical domain; useful only as a terminology style sample |
| `DaniilMako/even-russian-instructions` | not exposed (card claims 113 k) | **CC-BY-NC-4.0** | non-commercial licence — check before shipping |
| `bond005/NEREL_instruct` | not exposed (<10 k) | MIT | NER/relations turned into prompts |
| `MERA-evaluation/MERA` | benchmark, 2 290 downloads | MIT | 20+ RU tasks in instruction form (§13.4) |

### 13.2 Literary, parallel and target-side prose

| Dataset | Rows | Licence | Use |
| --- | --- | --- | --- |
| `Imperius/ru-classic` | 6 903 506 | CC0-1.0 | 866 MB of clean 19th–early-20th c. Russian prose, 61 authors, from lib.ru — **real target-side style** |
| `IlyaGusev/ficbook` | 1 390 475 stories | see card | modern Russian prose, dialogue, names (§5.1) |
| `IlyaGusev/librusec_full` | 496 858 books | see card | broad genre coverage, translator credits |
| `KvaytG/en-ru-parallel-20m` | 20 000 000 | other | the biggest EN-RU pair pool found; must be filtered, not trusted |
| `limloop/ru_en_story_pairs` | 118 499 | MIT | RU-EN story pairs (~500–800 words each); card carries a content notice |
| `SagiAbd/KazLit-Parallel` | 71 096 pairs (card) | CC-BY-4.0 | KK/RU/EN literary alignment |
| `KvaytG/en-ru-parallel-books` | not exposed | Apache-2.0 | sci-fi books, sentence-aligned — small, clean |
| `issai/kazparc` | not exposed | see card | KK/RU/EN/TR, human + synthetic mix |
| `Helsinki-NLP/opus-100` | not exposed | CC-BY-4.0 | general EN-RU pairs (§12.8) |
| `wmt/wmt19` | not exposed | see card | news-domain EN-RU |
| `lab-ii/translate`, `RUCAIBox/Translation` | not exposed | CC-BY-4.0 / see card | exist; verify contents before use |

### 13.3 Proofreading, spelling and GEC

Counts below were read from the datasets server or the card, and the nesting is the point:
these collections overlap heavily, so adding rows across them double-counts.

| Dataset | Rows | Licence | What it actually is |
| --- | --- | --- | --- |
| `melsmm/spell-correction-ru` | 1 030 565 (999 998 `synth_1m` + 30 567 `ready_30k`) | Apache-2.0 | synth: injected char/word/punctuation corruption + **50 k identity no-ops**; `ready_30k` is human and is itself dreux (24 998) + MultidomainGold (3 569) + RUSpellRU (2 000) |
| `ai-forever/spellcheck_punctuation_benchmark` | 13 605 (RUSpellRU 2 000 / MultidomainGold 3 569 train + 4 106 test / MedSpellcheck 1 054 / GitHubTypoCorpusRu 868) | MIT | **human**, 2-stage Toloka annotation, punctuation re-annotated by professional editors; spelling + punctuation only, no grammar |
| `dreuxx26/russian_gec` | 24 998 (not 25 362) | CC-BY-4.0 | templated single-token agreement fixes, **max 19 tokens**; prompt prefix is Spanish ("corregir ruso:") — a bug |
| `RussianNLP/RuSpellGold` | 1 711 (literature shard only 260) | Apache-2.0 | human, spelling only, test-only, many no-op rows |
| `p1746-lingua/ru-gec-v1` | 707 261 claimed | Apache-2.0 | **gated (manual approval)** — could not be inspected; no provenance beyond an integer `source` |
| `DenisB99/russian-spell-correction-dataset` | 1 184 (word-level pairs) | none declared | no README, no licence, 64 % identity rows |

Distinct **human** sentences across all six are roughly **30–35 k**, not 1.8 M. Nothing here
has span/edit-level (M2/ERRANT) labels — every set is whole-sentence pairs, which teaches
paraphrase rather than minimal correction. And literary prose is essentially absent: those
sets stop at ~19–40 tokens with no dialogue dashes, no multi-voice paragraphing, no
long-range agreement. Dialogue punctuation and long-range agreement have to be synthesised
with rules and editor validation (§15.5).

### 13.4 Benchmarks

`MERA-evaluation/MERA` (MIT, 20+ tasks) · `RussianNLP/russian_super_glue` (lowercase id —
`RussianNLP/RussianSuperGlue` returns 401) · `zouhar/last-translation-benchmark` (CC-BY-4.0)
· `yandex/WikiWebFacts` (1 K–10 K) · `yandex/HardMultiQA` (100–1 K).

### 13.5 Models

§12.8 has the RU shortlist with parameters, licence and context. Additions verified here:
`yandex/AliceAI-Foundation-80B-A3B-Base` (81.3 B / 3 B active, Apache-2.0, 262 144 ctx) ·
`yandex/AliceAI-T5-35B-A0.6B` · `Vikhrmodels/Vikhr-Nemo-12B-Instruct-R-21-09-24` ·
`Vikhrmodels/QVikhr-3-8B-Instruction` · `ai-sage/GigaChat3.1-10B-A1.8B` (MIT, MoE) ·
`yandex/YandexGPT-5-Lite-8B-instruct` and `-pretrain` (+GGUF) · `IlyaGusev/saiga_llama3_8b`
(8 K ctx only).

### 13.6 Code and tooling

| Repo | ★ | Role |
| --- | --- | --- |
| `github.com/hiyouga/LlamaFactory` | 75 932 | UI + YAML recipes for 100+ models; `lora_rank`/`lora_alpha`/`quantization_bit` in one file |
| `github.com/axolotl-ai-cloud/axolotl` | 12 673 | YAML pipelines, packing, `paged_adamw_8bit`, multi-GPU |
| `github.com/pytorch/torchtune` | 5 821 | PyTorch-native recipes; `recipes/configs/llama3_1/8B_qlora_single_device.yaml` = r 8, alpha 16, lr 3e-4, batch 2, 1 epoch |
| `github.com/datajuicer/data-juicer` | 7 228 | corpus cleaning/filtering at scale (operators, not prompts) |
| `github.com/argilla-io/argilla` | 5 195 | human review/annotation of generated pairs |
| `github.com/argilla-io/distilabel` | 3 453 | pipeline framework for synthetic data with LLM judges |
| `github.com/batsresearch/bonito` | 829 | ungated local model that turns raw documents into SFT pairs |
| `github.com/argilla-io/synthetic-data-generator` | 589 | small helper for dataset generation |
| `github.com/TemporaryLoRA/Temp-LoRA` | 128 | inference-time LoRA for long-document generation (§13.7) |
| `github.com/IlyaGusev/saiga` / `rulm` | 56 / 466 | the config source for §6 |
| `github.com/Koziev/NLP_Datasets` | 393 | RU corpora and augmentation tooling |

### 13.7 Papers worth reading before you spend money

| arXiv | Date | Why it matters here |
| --- | --- | --- |
| `2601.14277` | 2026-01-11 | "Which Quantization Should I Use?" — unified llama.cpp quant evaluation on Llama-3.1-8B; decides Q4_K_M vs Q5_K_M on evidence |
| `2509.07829` | 2025-09-09 | EN→RO literary translation resources built with open models — closest published analogue to this project |
| `2409.16539` | 2024-09-25 | context-aware, style-related incremental decoding for discourse-level literary translation |
| `2401.11504` | 2024-01-21 | Temp-LoRA: inference-time training improves long-text generation (d-BLEU/PPL gains on a novel-translation benchmark) |
| `2605.09015` | 2026-05-09 | LLiMba: adapting a 3 B model to a low-resource language on one GPU — the tokenizer/corpus playbook |
| `2409.06820` | 2024-09-09 | PingPong: multi-model judge protocol (how to evaluate without a human panel) |
| `2406.12822` | 2024-06-18 | separates translation defects from knowledge gaps in multilingual instruction data (round-trip test) |
| `2405.13929` | 2024-05-22 | Vikhr: the Russian instruction-tuned family — tokenizer additions and RU SFT data |
| `2603.10351` | 2026-03-11 | translationese bias in LLM-as-judge, and how to disentangle it |
| `2603.12050` | 2026-03-12 | translationese as a rational response to task difficulty |
| `2605.14890` | 2026-05-14 | tokenizer fertility vs zero-shot quality (measured on legal text) |

### 13.8 How to check a link before trusting it

Three calls settle almost everything:

- **HF dataset exists and how big** — `huggingface.co/api/datasets/<id>` for metadata and
  licence, then `datasets-server.huggingface.co/info?dataset=<id>` for `num_examples`.
  `401` means the repo does not exist or is gated; `501` means it is script-based with no
  parquet, so read the card instead. Never quote a row count you did not read this way.
- **GitHub repo is real** — `api.github.com/repos/<owner>/<repo>` (stars, `pushed_at`,
  `archived`). A repo that exists with 0 stars and one commit is a tutorial, not a dependency.
- **Paper is real** — `export.arxiv.org/api/query?id_list=<id>` and read the `<entry>`
  `<title>`; a malformed id returns an entry saying "Error", which naive parsing misses.

This is not pedantry: of the identifiers produced by an AI summary during this research,
two did not exist (`IlyaGusev/ru_turbofly`, `Den4ikAI/ru_instructions`) and two numbers were
wrong (`limloop/ru_en_story_pairs` is 118 499 rows, not "1 K–10 K"; `dreuxx26/russian_gec`
is 24 998, not 25 362).

### 13.9 Aligning parallel text (for building the training pairs)

| Tool | ★ | Notes |
| --- | --- | --- |
| `github.com/bfsujason/bertalign` | 167 | LaBSE sentence vectors + two-step DP; built for literary texts where 1-to-many mappings are normal |
| `github.com/thompsonb/vecalign` | 204 | linear-time Vecalign reimplementation; good for large corpora |
| `github.com/danielvarga/hunalign` | 132 | dictionary-based, fast, still fine for clean sentence-per-line input |
| `github.com/xy-cypher/LF-aligner` | 4 | Perl, translator-facing GUI; not for pipelines |

For our case (chapter → paragraph → sentence), align at paragraph level with Bertalign and
keep sentence alignment only inside aligned paragraphs; alignment errors at sentence level
are exactly the "near-copy / truncated pair" failures that the Kabardian run filtered out
by hand (§12.5).

### 13.10 Enforcing the output protocol at inference

The `mt` protocol is strict (XML blocks, `N=text` properties, one `<terms>` JSON). Instead of
hoping the model complies, the grammar can be imposed:

- `github.com/ggml-org/llama.cpp/tree/master/grammars` — GBNF grammars for llama.cpp; a GBNF
  file can force the exact block order, line count and JSON shape.
- vLLM structured outputs (`choice` / `regex` / `json` / `grammar`) — same idea server-side.
- `outlines`, `guidance`, `xgrammar` — library-level constrained decoding if the runtime is
  Python rather than llama.cpp.

Constraining decoding removes structure-loss and schema-drift failures (§9) at zero training
cost, leaving SFT to fix semantics and style. It is not free: grammar enforcement can bias the
model toward short, degenerate output if the grammar is stricter than the natural reply, so
gate it with the same §7 checks.

### 13.11 Evaluation tooling

| Tool | Where | Cost profile |
| --- | --- | --- |
| `github.com/Unbabel/COMET` (789★) | local, `wmt22-comet-da` | reference-based, cheap on CPU/one GPU |
| `github.com/NL2G/xCOMET-lite` (7★) | local, 278 M params | reference-free, keeps most of the quality of the 10.7 B XXL variant |
| `google/metricx-24-hybrid-xl-v2p6` on HF (78 k downloads) | local | strong MQM correlation; heavier than xCOMET-lite |

Metric choice matters less than the protocol: report COMET **and** a blinded judge **and**
major-error counts on a hand-checked sample, because lexical metrics reward literal
translation, which is the opposite of the literary goal (§12.4).

---
