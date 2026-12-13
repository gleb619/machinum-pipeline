# sample2-practical environment and backends

> Part of [the samples guide](../samples.md).

## Slot git binding

No sample2 pipeline file mentions git. `mt.json` binds one template module to every pipe:

```json
"meta": { "slot": "main" },
"slots": { "git": { "from": "./slots/git.ts", "pipelines": ["*"], "exclude": [], "enabled": false } }
```

`slots/git.ts` is the editable template `mt init` writes once. `loadRunnable()` fills its
`git://?slot=main` holes with each pipe's real endpoints and splices the commit-message tool before the
target; on close the in-place `git://` target commits only that pipe's output root with
`mt(<pipelineId>): …`. Pipes that end in a subflow whose child owns the target (`summary`, `ner`,
`glossary`, `glossaryIndex`, all of `translation`) have no root `.to()`, so v1 leaves them plain.
`enabled` ships `false` because the sample's outputs are gitignored here; `tests/slots-git.test.ts`
flips it on in a throwaway git repo (one scoped commit per pipe, chained reads, `.mt/history.jsonl`
fallback outside a repo). The explicit single-file form is sample1's `pipe13-slots.ts`.

## Environment knobs

- `MT_LLM_TOOL` — backend (`router`, `openrouter-free`, `openrouter-pool`, `ollama`, `mock`);
  mt.json `settings.llm.tool` is the file fallback. The default `mock` needs
  `MT_ALLOW_MOCK=1` outside the test suite. Real runs use `router`.
- `MT_LLM_USE=vault://openrouter-loop/<id>` — select a vault-stored credential set.
- `MT_LLM_MODEL_<STAGE>` — per-stage model override (`SUMMARY`, `NER`, `PREPROCESS`, `TRANSLATE`, …).
- `MT_TRANSLATE_SLOTS` — comma list of `summary,glossary,ner,vocab`; absent = all four.
- `MT_TRANSLATE_SLOTS_STRICT=1` — a missing slot artefact throws instead of warning.
- Body translation knobs — **settings first, env override**: `mt.json` sets
  `settings.translate.body.blockLines` (6) and `translate.body.concurrency` (3); `MT_TRANSLATE_BLOCK_LINES`,
  `MT_TRANSLATE_CONCURRENCY`, `MT_TRANSLATE_MAX_TOKENS` and `MT_TRANSLATE_TERMS` win when explicitly set.
  The `@mt/tools` defaults are per-line (`blockLines: 1`), `maxTokens` 2048 per line / 8192 in block mode,
  capped at 8192. `terms` follows the mode when no layer sets it (off in block mode).
- Title batch knobs — `MT_TRANSLATE_TITLE_MAX_TOKENS` > `mt.json` `settings.translate.title.maxTokens` >
  default 4096 (tool option wins over both). A thinking model can burn the budget on reasoning and come back
  empty; raise this or lower `llm.reasoningEffort` — the tool then fails loudly naming the budget.
- `MT_ONLY_CHAPTERS=1,2` or `MT_ONLY_CHAPTERS=1-3` — narrow every stage to the listed chapters.
- `MT_FORCE_BRANCH=translate|preprocess` — override the quality verdict.
- `MT_FORCE_CHAPTERS=1` — clear `.mt/cache` before the run, so `llm.cache: true` cannot serve
  an unchanged chapters pass from cached replies. Use it for an A/B measurement.

Measured on `books/book2` with `particle-ai/particle-1:free` (T263):

| config | chapters stage | names |
|---|---|---|
| block 6, concurrency 1 | 1581 s | drift |
| block 6, concurrency 3, glossary pinned | 986 s | clean |
| block 6, concurrency 3, glossary + index, terms off | **649 s** | **0 variants** |

## Free-models-only budget

Real backends must use an OpenRouter id ending in `:free`; `lib/llm.ts` refuses anything else
unless `MT_ALLOW_PAID=1` is set deliberately. The binding limit is the free-tier **request
quota**, not money.

| Path | Requests for book2 (21 chapters) |
|---|---|
| summary | ≈21 |
| NER | 1–8 |
| titles | ≈5 |
| translate (block mode) | ≈26 |
| preprocess (dirty branch only) | 0 clean / ≈21–42 dirty |
| retries/overhead | ≈0–5 |
| **total (clean branch)** | **≈55–65** |
| translate (per-line mode, rejected) | ≈310 |

Keep `MT_LLM_CACHE=1` so a 429 stop resumes without re-sending finished requests. Per-line mode
costs ~310 calls for book2 and must not be used against the free tier; block mode with per-line
fallback only for failed lines is the supported path.

## LLM backend

Stage tools take no `call` / `translate` by default: they resolve the backend at invoke time
(explicit factory argument > `MT_LLM_TOOL` / mt.json real backend > installed process mock >
factory default). Each sample2 phase file ends with
`defineProcess([...]).install(installSampleMock())`, which installs one scripted provider
(`lib/mock-llm.ts`) only when the resolved backend is `mock`; the named stage exports therefore
look exactly like real-LLM pipes.

- `MT_LLM_TOOL` = `router` | `openrouter-free` | `openrouter-pool` | `ollama` | `mock`
  (default `mock` — offline, no API key, no network; `MT_ALLOW_MOCK=1` is required outside
  tests, which run under `VITEST`).
- `MT_LLM_MODEL` selects the model; `MT_LLM_MODEL_<STAGE>` overrides it per stage.
- `mt.json` → `settings.llm.tool` / `settings.llm.model` are the file fallback; env wins. A
  gitignored `mt.local.json` imported by `mt.json` can hold local settings.

`sample2-practical` also supports per-pipe scope and prompt inspection:

```bash
MT_ONLY_CHAPTERS=1,2 pnpm run runner:chapters
mt run ./pipelines/04-translation.ts --only 1-3  # same, through the run flag
MT_TRANSLATE_PROMPT_LOG=$PWD/.mt-translate-prompts.jsonl pnpm run runner:chapters
# or run one whole phase
pnpm run runner:normalization
pnpm run runner:preparation
pnpm run runner:translation
```

Body translation env knobs:

| Variable | Default | Meaning |
|---|---|---|
| `MT_TRANSLATE_BLOCK_LINES` | `6` | Prose lines per body request. Measured on `books/book2` with `particle-ai/particle-1:free`: `40` drifts on structure (dropped/duplicated blank lines), falls back to per-line requests (7-14 calls per 16-line chapter) and breaks parity; `6` gives 3 calls per chapter with no fallback. Raise only after a parity run proves the model holds structure; values above `8` log one `warn`. |
| `MT_TRANSLATE_CONCURRENCY` | `1` | Chapters translated in parallel. |
