# SFT — communication format, target profile, why SFT

> Part of [the SFT guide](../sft-model.md).

## 1. What "ready for the format of communication" means

The engine never sends free-form prompts. Every LLM call is a **composed prompt
pair** plus a **strict reply shape** that is parsed by code, not by a human:

```text
system = <family>.system + llm.format.<mode> + <family>.output.<mode>
user   = wrapPromptInput(text, mode)
reply  = parsed by parseStructuredReply / extract*Entries / line parity
```

### 1.1 Work modes

`PromptWorkMode = 'plain' | 'xml' | 'properties'` (`PROMPT_WORK_MODES`,
`packages/tools/src/core/prompt-blocks.ts`). The mode decides how input lines are
wrapped and how the reply must be shaped:

| Mode | Input (`wrapPromptInput`) | Reply |
| --- | --- | --- | --- | --- |
| `plain` | bare text, one unit | one unit, same content, no wrapper |
| `xml` | `<context>…<result><id>N</id><origin>text</origin></result>…</context>` | one `<result>` per input id |
| `properties` | `N=text` pairs in `<context>` | `N=text` pairs, ids kept |

### 1.2 Per-family reply contracts

| Family | Prompt blocks | Required reply shape |
| --- | --- | --- |
| proofread / proofread-xml | `proofread.system`, `llm.format.*` | `<result><id/><text/><proofread/></result>`, one per paragraph, ids preserved |
| proofread-properties | `proofread.properties.*` | `N=corrected` |
| translate | `translate.system`, `translate.output.<mode>` | one output line per input line, then **exactly one** `<terms>[{"term","ru","type"}]</terms>` block |
| summary / summary-notes | `summary.system`, `summary.output.bullets` | plain `-` bullets, no numbering, no commentary |
| glossary (+ relations, enrich) | `glossary.*` | JSON array, field order `name`, `category`, `description`, `references`; `additionalProperties: false` |
| schema / metadata / entities | `schema-doc` prompts | mdshape / mermaid / single row — whole-chapter, never chunked |

### 1.3 What the code tolerates, and what it does not

- Parsers are tolerant about formatting drift but **not** about structure:
  `parseStructuredReply` demands non-empty content, numeric sort, contiguous
  `1..N`, and throws a retryable `StructuredReplyParseError` otherwise.
- The loop guard re-prompts with the failure reason appended, **max 3 attempts**,
  then falls back to the deterministic heuristic. A model that needs 3 attempts
  everywhere still "works" — it just costs ~3x tokens and silently degrades.
- Budgets come from tiktoken (`countTextTokens`), not the model's own tokenizer:
  `inputBudget = contextLimit − outputReserve − thinkReserve − overhead − reserve`
  (`core/chunk-processor.ts`). `contextLimit` comes from `modelContextLimit()`
  and its `MODEL_CONTEXT_LIMITS` table, overridable with `MT_CONTEXT_LIMITS`.

So the four failure classes worth training away are: **chatter**
(preamble, ```` ``` ```` fences, `thinking`), **structure loss** (dropped or
merged lines, id drift, invented tags), **schema drift** (extra JSON fields,
trailing commas, prose around JSON), and **unrequested edits** (rewriting style,
"improving" names, inventing glossary terms).

---

## 2. Target model profile

Text-only, on a 16 GB-VRAM-class GPU (a 2×16 GB box trains on one card and serves on
the other):

| Requirement | Value | Why |
| --- | --- | --- |
| Parameters | 7–9 B dense | protocol compliance + RU fluency at 4-bit |
| Weights on disk | **5–9.5 GB** (Q4_K_M … Q8_0) | text-only Q4 lands near 5 GB; Q6/Q8 stay inside the band |
| Native context | **≥32 K required, 128 K a bonus** | whole-chapter calls; chunk mode covers the rest, and long context is a serving comfort, not a correctness need (§15.2) |
| Modalities | text only | images deferred — no `mmproj`, no image token budget |
| Tokenizer/Chat template | untouched from the base model | prompts embed literal tags and markers |

### 2.1 Candidates — re-ranked 2026-11-08 (no Llama; newest Qwen/Gemma; 128 K demoted)

Method behind the table: parameters and context from each model's `config.json`, GGUF sizes
from the Hugging Face tree API (`unsloth/*-GGUF`), KV computed with the §3 formula, and
**Russian tokenizer fertility measured directly** — each `tokenizer.json` was run over this
repo's own Russian chapters (9 463 characters, 1 422 words):

| Model | Params | Native ctx | KV / token | GGUF Q4_K_S / Q4_K_M / Q5_K_M | RU chars/token (measured) | Licence | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Qwen3.5 9B** | 9.65 B | 262 144 | 128 KB | 5.39 / 5.68 / 6.58 GB | **3.08** (2.16 tok/word) | Apache-2.0 | **primary**: 128 K fits (5.39 + 4.6 GB q4_0 KV), 262 K native, cheap KV |
| **Gemma 4 12B it** | 11.96 B | 262 144 | **384 KB** | 6.76 / 7.12 / 8.41 GB | **3.10** (2.15 tok/word) | Apache-2.0 | quality alternative: best fertility, but KV caps context at ~32–48 K |
| **Gemma 4 E4B it** | 8.0 B (MoE, 4 B active) | 131 072 | **84 KB** (42 L / 2 kv / 256 d) | 4.84 / 4.98 / 5.48 GB | 3.10 | Apache-2.0 | **pilot**: 128 K needs only ~8 GB total — iterate cheap, train fast |
| Qwen3.5 4B | 4.66 B | 262 144 | 128 KB | 2.59 / 2.74 / 3.14 GB | 3.08 | Apache-2.0 | budget fallback, same tokenizer as 9B |
| Qwen3-8B | 8.19 B | **40 960** | 144 KB | 4.80 / 5.03 / 5.85 GB | **2.46** (2.71 tok/word) | Apache-2.0 | demoted: 41 K window *and* 26 % more tokens for the same Russian text |
| Qwen3.5 27B / Gemma 4 26B-A4B | 27 B / 26 B | 262 144 | — | 16.5 GB+ | — | Apache-2.0 | out: does not fit a 16 GB card at Q4 |

Reading:

- **Qwen3.5 9B is the default.** Same KV cost as the Llama 3.1 8B it replaces (128 KB/token),
  a 262 K window it can actually serve on 16 GB (Q4_K_S 5.39 GB + q4_0 KV 4.6 GB = **10 GB at
  128 K**), Apache-2.0, and a tokenizer 25 % more efficient on Russian than Qwen3-8B's.
- **Gemma 4 12B is the fidelity play.** Equal fertility, Apache-2.0 (Gemma 3 was not), but
  384 KB/token means 32 K costs 3.5 GB of KV and 64 K costs 6.9 GB — usable only because the
  pipeline chunks by budget anyway (§15.2). Choose it if rubric-judged prose quality beats
  window size.
- **Gemma 4 E4B is the experiment platform.** 84 KB/token and 4.84 GB of weights mean 128 K
  costs ~8 GB, so prompt/protocol iteration is cheap; it is also the MoE one, so it is the
  cheapest to serve at the end.
- **Qwen3-8B is no longer the safe pick.** It was chosen for protocol compliance at 41 K; the
  new tokenizer measurement plus the demotion of 128 K leave it strictly worse than Qwen3.5 9B
  on both axes.
- **All three "new" models are multimodal checkpoints** (`image-text-to-text` / `any-to-any`:
  `Qwen3_5ForConditionalGeneration`, `Gemma4UnifiedForConditionalGeneration`). Using them
  text-only is fine — serve without `--mmproj`, exactly as §8 says — but the *trainer* must
  load them through the vision-capable loader. That is a real integration risk: verify it on
  the target box before committing a run, and keep **Qwen3-8B as the text-only fallback** if
  the training stack cannot load the unified architecture.

For a 500 k-character novel: 161 k tokens on Qwen3.5/Gemma 4 versus 203 k on Qwen3-8B — the
tokenizer alone is worth ~20 % of every context budget and every API bill.

---

## 3. Memory math (decides the serving config)

KV cache per token = `2 × layers × kv_heads × head_dim × bytes`, where
`bytes` = 2 (fp16), ~1.06 (q8_0) or ~0.56 (q4_0) per element.

| Model | KV/token (fp16) | 128 K fp16 | 128 K q8_0 | 128 K q4_0 |
| --- | --- | --- | --- | --- |
| Qwen3.5 9B / 4B (32 L / 4 kv / 256 d) | 128 KB | 17.2 GB | 9.1 GB | 4.8 GB |
| Qwen3-8B (36 L / 8 kv / 128 d) | 144 KB | 19.3 GB | 10.3 GB | 5.4 GB |
| Gemma 4 12B (48 L / 8 kv / 256 d) | 384 KB | 51.5 GB | 27.4 GB | 14.5 GB |
| Gemma 4 E4B (42 L / 2 kv / 256 d) | 84 KB | 11.0 GB | 5.8 GB | 3.1 GB |
| Vikhr-Nemo-12B (40 L / 8 kv / 128 d) | 160 KB | 21.5 GB | 11.4 GB | 6.0 GB |
| Qwen2.5-7B (28 L / 4 kv / 128 d) | 56 KB | 7.5 GB | 4.0 GB | 2.1 GB |

One more column exists, off the stock build: the **TurboQuant** KV fork
(`github.com/AmesianX/TurboQuant`, ★92) advertises a **4.71×** reduction over FP16
(`-ctk tbqp3 -ctv tbq3`), which puts an 8 B model at 128 K near **3.4 GB** of KV, or
**~9.3 GB** together with Q4_K_M weights. It is a third-party CUDA-only fork, not stock
llama.cpp — treat it as an experiment with a fallback (§14.1).

Consequences:

- **An 8 B text model at 128 K fits one 16 GB card only with quantized KV**:
  4.9–5.0 GB weights (Q4_K_M) + 4.8 GB (q4_0 KV) + ~1 GB runtime ≈ 11 GB.
  fp16 KV (17 GB) does not fit.
- **Native window is a per-model fact, not a family fact.** Qwen3-8B stops at 41 K
  unless YaRN/rope scaling is enabled in the GGUF; Llama 3.1 8B and Gemma 3 declare
  131 072 natively. Do not promise 128 K because a sibling model had it.
- **Gemma 3 12 B cannot do 128 K under any quant** on 16 GB. Use it at 16–32 K.
- `llama.cpp` does **not** spill KV to system RAM by itself. With all layers
  offloaded it OOMs; you must pass `-ctk q8_0 -ctv q4_0` (Flash Attention on) or
  lower `--n-gpu-layers`.
- Text-only removes the image budget: no `--mmproj`, no ~1–2 K tokens per image on top
  of the text context.

Training is a different budget: QLoRA activations, not attention matrices, are
the limit. 2 K–8 K sequences are comfortable on 16 GB; 32 K is borderline at
batch 1; **128 K training is not possible** — and is not needed (§5.4).

---

## 4. Why SFT rather than prompting

Prompt engineering already carries this project: the blocks are long, explicit
and full of edge cases ("do not reformat tags", "output only XML", "keep
[bracketed] markers"). Small models spend that instruction budget on
compliance and lose it on the actual editing. An adapter trained on the *same*
prompt blocks internalises the protocol, which buys:

1. first-pass parse rate near 100% (no loop-guard retries ⇒ ~3x fewer tokens);
2. line/paragraph parity that survives retries and chunk merges;
3. fewer `<terms>`/JSON schema violations, so the glossary stage stops falling
   back to heuristics;
4. stable behaviour at chunk boundaries (the runtime splits by
   `adaptiveSemanticChunks`, training pairs must be split the same way).

Do **not** change the prompt blocks after training without retraining (§6, §9).

---
