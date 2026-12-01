# Samples

Three runnable samples cover the feature set. All live in the pnpm workspace and double as integration tests:

- `sample1-tutorial` — tutorial/showcase of the project's human-facing features: ten numbered
  pipes, fixtures, demo data. Runs against `books/book1` plus deterministic lorem-ipsum fixtures;
  it is not a real full book run.
- `sample2-practical` — the real pipeline: processes `books/book2` (21 chapters) end-to-end
  (extract, glossary, summarize, translate, `bookCompiler` → `book://`).
- `search-index` — builds the admin-UI/TUI search index (`.mt/index/search.json`) with a pipeline
  from `jsonl://` or `events://`, then queries it through `GET /api/search`.

Deprecated samples (old `sample0`…`sample5` directories) are archived under
`samples/depricated/` for reference; they are not in the pnpm workspace and do not run in
test gates.

| Sample | Path | What it demonstrates |
|---|---|---|
| sample1-tutorial | `samples/sample1-tutorial` | Ten numbered pipes, simple → complex: `from → use → to`, HTTP source + URI aliases + a custom waypoint, multi-tool chains/subflows/batch, `.fork()` branches, chunking + the structure ladder, stop/resume, normalize + analyze (summaries/glossary/`<term>` tagging), line-by-line EN→RU translation with parity lint, the LLM tool gallery, and the secret-backend demo. Input: `books/book1` plus deterministic lorem-ipsum fixtures. |
| sample2-practical | `samples/sample2-practical` | Real book translation prep against `books/book2` (21 chapters): extract EN chapters, batch-translate titles, extract a glossary, summarize each chapter for context, translate the body line by line with parity lint, and assemble the result with `bookCompiler` → `book://`. Output under `chapters/ru/` and `chapters/book/`. |
| search-index | `samples/search-index` | Offline search index dogfooding: `extract-search-doc` + a `batch://` child running `build-search-index` fold `jsonl://` chapters (full rebuild) or `events://` run events (live) into the versioned, capped, atomically written `.mt/index/search.json`; the test then queries it through `GET /api/search`, including a fuzzy typo. |

`sample2-practical` keeps only sample-specific glue in `lib/` (LLM/mock configuration and
`books/book2` paths). Every reusable stage — stats, split, quality gate, glossary index,
vocabulary, entities, output emitters, preprocess, batch titles, LLM picker — comes from
[`@mt/tools`](../../packages/tools/), so the next book project imports the package
instead of copying `lib/`.

Adding a new sample: see [adding-a-sample.md](adding-a-sample.md).

## sample2-practical book flow

`pnpm run runner` runs three phase processes in dependency order:

| Phase | Entry point | Stages | Artefacts |
|---|---|---|---|
| Normalization | `pipelines/01-normalization.ts` | `stats` → `split` → `quality` | `schema/stats.json`, `chapters/normalized/` with `quality:` frontmatter |
| Preparation | `pipelines/03-preparation.ts` | `summary` → `ner` → `vocabulary` → `glossary` → `glossary-index` → `quality` → `seed-prepared` → `preprocess` → `fixate` | summaries, entities, vocabulary, glossary, index, quality verdict (+ `per1kTypos` frontmatter append), `chapters/prepared/` working copy (seed → repairs → fixated chunks) |
(feat(sample2): move CPU quality signals into phase 01 (S2))
| Translation | `pipelines/04-translation.ts` | `translate-chunks` → `translate-titles` → `assemble` | `chapters/ru/`, `chapters/book/` |

Each phase file exports every stage as a named pipeline (`--pipeline <export>`), so one stage can
still be run alone (`pnpm run runner:summary`, `pnpm run runner:chapters`, …). Every stage writes
one artefact under `chapters/`; later phases read the earlier artefacts, so the phase order is
part of the contract (`split` and phase 01's `quality` read `schema/stats.json`; phase 03's
`quality` writes `schema/quality.json` from the `@normalized` frontmatter, `preprocess` reads it).

| Stage export | Artefact | Backend |
|---|---|---|
| `01-normalization.ts#stats` | `chapters/schema/stats.json` (junk filters inline in the stream) | CPU |
| `01-normalization.ts#split` | `chapters/normalized/chapter<N>.md` — the full renumbered book, an identity copy when nothing is oversized (`@normalized`) | CPU |
| `01-normalization.ts#quality` | `quality:` frontmatter on every `@normalized` chapter: `words`, `bodyChars`, `ratioToMean` from the stats mean, and the offline signals (no proper-noun typo pass yet) | CPU |
| `03-preparation.ts#summary` | `chapters/schema/chapter<N>.summary.md` | LLM |
| `03-preparation.ts#ner` | `chapters/schema/entities.json` + `chapters/schema/chapter<N>.entities.json` | LLM |
| `03-preparation.ts#vocabulary` | `chapters/schema/vocabulary.json` | CPU |
| `03-preparation.ts#glossary` | `chapters/glossary.json` | LLM |
| `03-preparation.ts#glossaryIndex` | `chapters/glossary-index.json` | CPU |
| `03-preparation.ts#quality` | appends `per1kTypos` to the same frontmatter, then `chapters/schema/quality.json` (verdict `translate` or `preprocess`) | CPU |
| `03-preparation.ts#seedPrepared` | byte-identical copy of `@normalized` into `chapters/prepared/chapter<N>.md` through the pruning `@prepared-out` alias | CPU |
| `03-preparation.ts#preprocess` | repaired chapters written back into `@prepared` (copy-on-write) + `chapters/schema/preprocess-report.json` | LLM (only on the `preprocess` branch; a `translate` verdict makes it a no-op) |
| `03-preparation.ts#fixate` | budget-sized `---` chunk boundaries written into every prepared chapter in one pass over `@prepared` | CPU |
(feat(sample2): move CPU quality signals into phase 01 (S2))
| `04-translation.ts#translateChunks` | `chapters/ru/chapter<N>.md` (fixated parts assembled per chapter) | LLM (block mode) |
| `04-translation.ts#translateTitles` | RU titles pasted into the ru chapter docs (heading; frontmatter `title:` when a block exists) | LLM |
| `04-translation.ts#assemble` | `chapters/book/book.md` + `book.json` | CPU |

The body flow is chunk-based (docs/plans/translation-slots-chunks.md), with the chunk plan kept
in the chapter markdown itself. `seedPrepared` copies `@normalized` into `chapters/prepared/`
(`@prepared`), `preprocess` repairs the failed chapters there in place (copy-on-write), and the
single `fixate` pass splits every prepared chapter into budget-sized parts
(`translate.budget.*` in mt.json, `MT_TRANSLATE_BUDGET_*` env overrides) joined by `---`
separator lines; existing separators are reused on a rerun. There is no JSONL sidecar.
`translateChunks` reads `@prepared-chunks` (`chapter://./chapters/prepared?split=chunks`), so
each envelope is one fixated part; it translates the parts with the chapter's context slots and
reassembles each chapter with a blank line between parts. Translation never splits or
preprocesses the book — `runner:fixate-chunks` (seed + fixate; or the full preparation process)
must run after a source, budget or `MT_ONLY_CHAPTERS` change. The seed writes through
`@prepared-out` (`?prune=true`) so stale chapters cannot leak into a narrowed rerun;
`preprocess` and `fixate` write through the non-pruning `@prepared` alias.

Titles are translated after the bodies (the paste needs the ru files) and live in the ru chapter
docs themselves; no `titles.json` is written or read anymore. **Migration:** a `titles.json` from
an older run is simply ignored — delete it (or leave it; nothing reads it).

The preparation process builds the `@mt/tools` preprocess stage at start-up, but the stage reads
the quality verdict lazily at run time: `quality` runs earlier in the same process, so the branch
decision is current and the no-op path stays free of LLM calls and output files.

`glossary` runs before the quality gate and before `translate-chunks`: the `@mt/tools` quality
stage reads `chapters/names.json`, the NER entities and the glossary as a proper-noun allowlist,
and the translator pins every `ru` it finds. The extractor alone is not enough — it proposes
non-names (`March`, `Lock`) and leaves `ru` empty, so the model invents a render per paragraph.
`scripts/apply-names.ts` (run by `pnpm run book` right after the `glossary` stage, or manually
with `--dry-run` first) rewrites every entry against the
editorial `chapters/names.json` table, uses its `gen` for possessives, marks everything else
`ignored`, and adds table names the extractor missed. Two real runs of `book2` with an empty
glossary produced three spellings of the same names; the table keeps one.

### Slot git binding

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

Environment knobs:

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
- `MT_ONLY_CHAPTERS=1,2` — narrow every stage to the listed chapters.
- `MT_FORCE_BRANCH=translate|preprocess` — override the quality verdict.

Measured on `books/book2` with `particle-ai/particle-1:free` (T263):

| config | chapters stage | names |
|---|---|---|
| block 6, concurrency 1 | 1581 s | drift |
| block 6, concurrency 3, glossary pinned | 986 s | clean |
| block 6, concurrency 3, glossary + index, terms off | **649 s** | **0 variants** |

### Free-models-only budget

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

## Tutorial pipe map

| Pipe | Lesson |
|---|---|
| `pipe01-beginning.ts` | Minimal source → shipped tool → target; typed chapter trees; `statFreq`; `console://` |
| `pipe02-waypoints.ts` | `hs://` HTTP ingestion, `@en` / `@ru` aliases, sample-owned `my-target://` |
| `pipe03-tools-multitool.ts` | Six-tool chain, batch subflow `.subflow('batch://?size=N', pipe)`, subflow composition, `batch://` views |
| `pipe04-forks.ts` | Parallel `.fork('chapter-views', [...])` branches with isolated envelopes; plus a named-event publisher/subscriber pair (`eventsSuite`) |
| `pipe05-chunks-ladder.ts` | `chunkSplit`, separator reuse, chunks → paragraphs → lines → words / tokens, series split |
| `pipe06-stop-resume.ts` | SIGINT pause, latch files, `mt resume` with no duplicate lines |
| `pipe07-normalize-analyze.ts` | Raw JSONL → clean markdown → summaries + glossary + `<term>` tagged text |
| `pipe08-translate-mock.ts` | Glossary-aware titles + line-by-line body translation, parity lint, plain/xml/properties modes |
| `pipe09-llm-tools.ts` | One tiny pipeline per LLM tool, side-by-side input/output reports |
| `pipe10-secrets.ts` | Vault ref resolution with the built-in `secrets:` backend |
| `pipe11-git-persist.ts` | `git://…?via=jsonl&branch=…&commit=on-close` worktree target (auto-commit + ff merge on close); `gitCommit` with option vs `meta.commitMessage` messages; `gitStage` with explicit pathspecs |
| `pipe13-slots.ts` | Slot template: `definePipeline(config, gitPipe)` runs a plain `range://` → `md://` pipe inside a git flow (message tool + in-place, pathspec-scoped commit on close) |
| `pipe14-error-policies.ts` | `onError` policies: one plain tool rejects a marker item, `skip-item` logs the drop and lets the siblings through (`done`), `fail-run` aborts the same stream (`failed`), `dead-letter` appends the envelope + error to `dead-letter.jsonl` and still finishes (`done`) |

Integration tests live under `samples/*/tests/` and are part of the pre-merge gate
(see [change-workflow.md](../change-workflow.md)). Both samples use `fileParallelism: false`
because pipes share the sample directory.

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

## Running a sample

```bash
cd samples/sample1-tutorial
pnpm install
pnpm run example
pnpm run cleanup

cd ../sample2-practical
MT_ALLOW_MOCK=1 pnpm run example
```

`pnpm run info` (both samples) prints the effective `mt.json` with secrets masked, plus `.mt` state
sizes, run statuses and timings.

Generated artefacts (`chapters/`, `runs/`, `reports/`, `out/`) are machine output, so they sit
outside the lint scope.

`sample2-practical` guards what `pnpm run cleanup` deletes: it refuses while a run holds
`.mt/run.lock` (`cleanup: a run is writing this project …; stop it first`), and once an assembled
book (`chapters/book/`), translations (`chapters/ru/`) or `runs/` backups exist it prints the file
count of every target and exits 1 until you add `--force`. `--dry-run` prints that same blast
radius and removes nothing; `--keep-glossary` additionally preserves the human-approved
`chapters/glossary.json`; `--root <dir>` cleans another checkout. `runs/` and
`chapters/names.json` are never targets — the frozen backups are the only evidence of past runs
and the names table is hand-edited — so no flag erases them, and an unknown flag is an error
rather than a silent no-op. `sample1-tutorial` deletes only its own demo output, so its `cleanup`
stays a plain `rm -rf`.

## Comparing two runs

`pnpm run book` runs the whole chain, records wall time per stage in `runs/<label>/timings.json`
after every stage (so a crash keeps the measurements) and freezes the artefacts with
`runs/<label>/meta.json` (config, counts, timings). `pnpm run compare` then builds a read-only
markdown report from two frozen runs.

```bash
pnpm run book -- --label A
pnpm run book -- --label B
pnpm run compare A B            # writes reports/compare-A-vs-B.md
```

The report holds the git HEADs and timings, the resolved model per stage, a config diff (only
knobs that differ), a per-stage time table with the delta and `ms per chapter`, and a per-chapter
quality table side by side: EN/RU line counts, parity errors, Cyrillic share, RU/EN length ratio,
foreign-script hits and metadata leaks. A Names section compares each run's RU text against
`chapters/names.json`, listing pinned-name hits and drifting variants such as `Надия` for `Надя`.
The verdict names the quality and speed winner; the command exits 1 when either run has a hard
defect (parity error, foreign-script hit or metadata leak). Name variants are a quality signal
only and never change the exit code.

## Preference pairs for training

A run with `MT_SCORED=1` appends one `.mt/scored-candidates.jsonl` line per scored block call
(the prompt plus every candidate reply). `scripts/export-preference-pairs.ts` turns that report
into preference pairs offline — the winning reply as `chosen`, the best-scoring loser as
`rejected` — for the SFT/DPO dataset pipeline:

```bash
cd samples/sample2-practical
MT_SCORED=1 pnpm run runner:chapters
npx tsx scripts/export-preference-pairs.ts \
  --in .mt/scored-candidates.jsonl --out .mt/preference-pairs.jsonl
```

Calls closer than `scoreGap 0.10`, identical replies and repeated `promptHash + chosen` lines are
dropped; the script prints `pairs=… dropped=…` plus per-stage counts. Each line carries
`schema: 1` so a shape change is visible to the consumer instead of silently breaking a training
run.

## Running manually (packed local deps)

```bash
cd samples/sample2-practical
pnpm -C ../../packages/core pack --pack-destination ./vendor
pnpm -C ../../packages/cli pack --pack-destination ./vendor
pnpm -C ../../packages/tools pack --pack-destination ./vendor
npm install --no-audit --no-fund
MT_ALLOW_MOCK=1 pnpm run runner
```
