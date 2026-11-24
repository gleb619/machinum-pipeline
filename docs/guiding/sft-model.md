# Preparing a model for the pipeline (SFT)

← [Docs layout](../README.md) · see also [tools steering](../steering/tools.md), [architecture](architecture.md)

This guide explains what it takes to get a **local, self-hosted model** to speak
machinum-pipeline's LLM protocol reliably, and how to build the fine-tuning (SFT)
data for it out of this repo's own artifacts.

Nothing here changes `mt`. A fine-tuned model is just another OpenAI-compatible
endpoint registered in `mt.json` (§8).

**Scope (2026-11-08): text only.** Image/scan input is deferred, so the model needs no
vision tower. That frees VRAM, removes the projector from the artifact and takes the
cheap text bases on Together ($0.34/1 M tokens) as the default lane (§11).

**On the 128 K requirement.** It is a serving convenience, not a correctness requirement:
a 4 K–8 K window plus previous-sentence context and retrieved style pairs recovers most of
what long context buys, and measured discourse-level work (§15.2) shows the gain comes from
training and prompting rather than from the window. Buy 128 K if it is free; do not pay for
it, and do not train for it.

---

## Sections

- [intro](sft-model/intro.md) — what "ready for the format" means, target model profile, memory math, why SFT
- [data](sft-model/data.md) — building the SFT dataset from this repo
- [training](sft-model/training.md) — QLoRA recipe, acceptance gates, wiring into `mt`, pitfalls, phasing
- [cost](sft-model/cost.md) — opportunities and cost (Together AI, Vast.ai), field notes
- [landscape](sft-model/landscape.md) — Russian model and dataset landscape
- [registry](sft-model/registry.md) — link registry (datasets, models, code, papers)
- [serving](sft-model/serving.md) — serving numbers, tokenizer economics, SFT lessons, evaluation practice
- [deep-dives](sft-model/deep-dives.md) — papers that answer the open questions
