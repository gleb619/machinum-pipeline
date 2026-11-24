# SFT — building the dataset

> Part of [the SFT guide](../sft-model.md).

## 5. Building the SFT dataset from this repo

### 5.1 Where the pairs come from

| Source | Path | What it gives |
| --- | --- | --- |
| Parallel corpus | `books/book1/chapter-*.en.md` + `chapter-*.ru.md` | human-quality EN→RU pairs, 5 chapters |
| Source-only corpus | `books/book2/chapter-*.en.md` | input distribution for proofread/summary/glossary |
| Prompt log | `MT_TRANSLATE_PROMPT_LOG=.mt-translate-prompts.jsonl` | every rendered `(system, user)` prompt the translator sent |
| Run artifacts | `.mt/` checkpoints, `events.jsonl`, `logs/<step>.log`, `run.log` | tool sequence, chunk sizes, retry counts |
| LLM records | `<tool>Llm` variable (`attempts`, `tokens`, `model`, `fallbackUsed`, `lastFailure`) | which replies failed the loop guard, and why |
| Dead letters | `.mt/` dead-letter entries | realistic hard failures |
| Public RU corpus (style + terminology) | `IlyaGusev/ficbook` — 1.39 M stories, 133 GB, per-part `clean_text` | modern Russian prose voice, dialogue, names |
| Public RU classics (target-side style) | `Imperius/ru-classic` — 6.9 M rows, 866 MB clean text, 61 authors, lib.ru, CC0-1.0 | 19th–early-20th c. prose: the register literary translation must reach |
| Public RU corpus (books) | `IlyaGusev/librusec_full` — 496 k books, 331 GB, `sections` + metadata | broad genre coverage, translator credits, annotations |
| Public RU summarization | `IlyaGusev/gazeta` — 60.9 k news + summaries | summary-tool style, bullet compression |
| Public RU SFT, pre-scored | `IlyaGusev/saiga_scored` — 41.6 k dialogues with `opus_score`, `is_bad_by_regex`, topic/complexity labels | quality-filtering precedent: keep `opus_score ≥ 8` |
| Public RU instruction mixes | `IlyaGusev/ru_turbo_alpaca`, `ru_turbo_saiga`, `ru_sharegpt_cleaned`, `pippa_ru` | general RU instruction following, guard against fluency collapse |

Corpora are raw material, not training triples: `ficbook` / `librusec_full` give the
*Russian side* of a translation or the *input* side of proofreading; the instruction
pairs still come from §5.2.

### 5.2 Teacher-student distillation (the practical path)

1. Run the real pipelines (`samples/sample2-practical/pipelines/*.ts`) against a
   strong API model with `MT_TRANSLATE_PROMPT_LOG` on and full logging.
2. Capture `(systemPrompt, userPrompt, reply)` triples — the system prompt is
   already the composed block set, so the training distribution equals production.
3. Filter with the repo's own validators (`parseStructuredReply`,
   `extractXmlResultEntries`, `extractPropertiesEntries`, `lintLineParity`,
   glossary schema check). Keep only first-attempt passes.
4. Convert to chat JSONL with `tokenizer.apply_chat_template` — one `text` field,
   not a hand-written `conversations` field.

This is cheaper and safer than scraping novels: the model learns *this* protocol,
not generic literary editing.

Two published variants worth copying when the teacher is expensive:

- **Seed → generate (CRAFT-style).** Take real material (your chapters, `ficbook`
  fragments, `gazeta` pairs) as seeds and let a strong model generate the
  target-side pairs in batch. One published run: 30 k pairs for ~$310 in batch API
  calls, which was 93 % of the whole project budget (§12).
- **Fluency-repair triplets.** Produce a literal hypothesis (cheap translator) and a
  fluent paraphrase (strong general LLM), keep `(source, good, bad)` — Yandex used
  exactly this to convert noisy parallel data into DPO material (§12).

One-generation rule: synthesise **once**, from real text, and keep real targets as anchors;
iterating synthesis on synthesis causes documented model collapse (§12.12).

### 5.3 Task mix (target proportions)

| Family | Share | Mode balance |
| --- | --- | --- |
| translate (incl. `<terms>` block) | 35% | match production mode per target language |
| proofread | 30% | xml 50% / properties 30% / plain 20% |
| summary / summary-notes | 15% | plain bullets |
| glossary (+ relations/enrich) | 15% | JSON only |
| schema / metadata / entities | 5% | whole-chapter, single call |

Add **5–10% hard negatives**: already-correct lines where the right answer is the
original text unchanged, and chapters whose correct glossary answer is `[]` plus
an empty `<terms>` block. Without them, the adapter learns to always edit and
always invent terms.

### 5.4 Sequence lengths and long context

- Train at 2048–8192 tokens, aligned to the chunker's `splitUnit` (paragraph →
  sentence → line), so a training example is exactly one runtime chunk.
- Keep **2–5% of samples at 16–32 K** so position handling does not collapse.
- Never train at 128 K: the base model already has that window; SFT only needs to
  teach the protocol, and the runtime prefers `chunkMode: 'auto'` anyway.

### 5.5 Volume

- ~3–10 K samples: format compliance, tag fidelity, JSON validity.
- 20–50 M tokens: terminology and style consistency for one book series.
- Held-out 5% split, stratified by family **and** by mode.

---
