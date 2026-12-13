# sample2-practical — prepare a real book translation

A practical pipeline set for translating `books/book2` (21 English chapters, *The Quiet Frequency*)
into Russian. It is the workflow you would run on a real book: extract the chapters, translate the
titles, extract a glossary, summarize each chapter for context, translate the body line by line with
parity linting, and assemble the result into one book.

With no local settings the resolved backend is the offline `mock`; a deliberate mock run outside
the test suite needs `MT_ALLOW_MOCK=1`. Switch to a real model with environment variables or
`mt.local.json`.

Reusable stages (stats, split, quality gate, glossary index, vocabulary, entities, output
emitters, preprocess, batch titles, LLM picker) live in [`@mt/tools`](../../packages/tools/).
This sample keeps only mock LLM answers and the `MT_ALLOW_MOCK` / `MT_ALLOW_PAID` policy in `lib/`.

Each phase file ends with
`defineProcess([...], { id: 'practical-<phase>' }).install(installSampleMock())`.
`installSampleMock()` returns a `ProcessInstall` and is a no-op unless the resolved backend is
`mock`; when it is, it installs one scripted provider process-wide (`lib/mock-llm.ts`). Stage
factories resolve the backend at invoke time, so the named stage exports stay plain pipelines with
no per-stage `call` or mock callbacks.

## Pipes

Three phase modules. Each phase module exports its individual stages as named pipelines and a
default process that runs them in order; the process keeps one run/checkpoint per stage. The
filtering examples live as extra named exports in `01-normalization.ts` and are not part of its
default process.

| Phase | Entry point | Stages (named exports) |
|---|---|---|
| Normalization | `pipelines/01-normalization.ts` | `stats` → `split` → `quality` |
| Preparation | `pipelines/03-preparation.ts` | `summary` → `ner` → `vocabulary` → `glossary` → `glossaryIndex` → `quality` → `seedPrepared` → `preprocess` → `fixate` |
| Translation | `pipelines/04-translation.ts` | `translateChunks` → `translateTitles` → `assemble` |
| Filtering (example) | `pipelines/01-normalization.ts` | `cleanup` → `seriesFilter` (extra exports, not in the default process) |

`pnpm run book` names the phase 01 `quality` pipeline `quality-signals`: it writes the signals the
phase 03 `quality` gate appends to, so it runs after `split` and before `summary`.

| Stage export | Job |
|---|---|
| `01-normalization.ts#stats` | measure every chapter (junk filters inline in the stream) → `chapters/schema/stats.json` |
| `01-normalization.ts#split` | split chapters over the stats threshold and renumber the whole book → `chapters/normalized/chapter<N>.md` (`@normalized`); an identity copy when nothing is oversized |
| `01-normalization.ts#quality` | CPU-only signals (length, ratio to the stats mean, offline checks) → `chapters/schema/quality-signals.json`; `chapters/normalized/` stays byte-identical |
| `01-normalization.ts#cleanup` | drop blank/whitespace-only/stub chapters → `chapters/filtered/cleanup/` |
| `01-normalization.ts#seriesFilter` | keep chapters over 1.5x the average → `chapters/filtered/series/` |
| `03-preparation.ts#summary` | per-chapter summary → `chapters/schema/chapter<N>.summary.md` (prompt context only) |
| `03-preparation.ts#ner` | book entities → `chapters/schema/entities.json` + per-chapter projections |
| `03-preparation.ts#vocabulary` | statistical n-grams → `chapters/schema/vocabulary.json` |
| `03-preparation.ts#glossary` | cross-chapter term extraction → `chapters/glossary.json` |
| `03-preparation.ts#glossaryIndex` | project the glossary onto the chapters where it occurs |
| `03-preparation.ts#quality` | adds the proper-noun typo signal to the phase-01 rows → `chapters/schema/quality.json`; no chapter is rewritten |
| `03-preparation.ts#seedPrepared` | copy `@normalized` byte-identically into `chapters/prepared/` (`@prepared`) through the pruning `@prepared-out` alias, so the working copy always holds the whole book |
| `03-preparation.ts#preprocess` | conditional typo/proofread/gender pass that repairs the failed chapters in `@prepared` (copy-on-write; `@normalized` stays untouched) plus `schema/preprocess-report.json`; the whole stage is a `filter://gate/preprocess` no-op on a `translate` verdict |
| `03-preparation.ts#fixate` | fixate every prepared chapter into budget-sized `---`-separated chunks (`translate.budget.*`) in one pass over `@prepared`; existing separators are reused |
| `04-translation.ts#translateChunks` | read `@prepared-chunks` (one envelope per fixated `---` part), tag terms, load the context slots per chapter, one LLM call per line/block, parity lint, assemble parts → `chapters/ru/chapter<N>.md` |
| `04-translation.ts#translateTitles` | one xml request per five titles → pasted into the ru chapter docs (heading; frontmatter `title:` when a block exists) — no `titles.json` |
| `04-translation.ts#assemble` | numeric chapter sort → `bookCompiler` → `chapters/book/book.md` + `book.json` |

Preparation stages take no tool options. Their defaults resolve through the `constants` chain
(per-call variable → `settings.constants.<NAME>` → `MT_CONST_<NAME>` → the `@mt/core` fallback).
`mt.json` declares the sample-specific vocabulary values (`STAT_FREQ_MAX_NGRAM=4`,
`STAT_FREQ_MIN_WORD_LENGTH=3`, `STAT_FREQ_TOP_K=2000`) and `GLOSSARY_CHUNK_MODE=auto`.

Order matters: `normalization` writes the size and split artefacts; `preparation` builds the
prompt context and the translate/preprocess verdict; `translation` consumes both and assembles
the RU output. Run the phases in that order.

The body flow keeps its plan in the chapter markdown itself. `seedPrepared` first copies
`@normalized` into `chapters/prepared/` (`@prepared`), `preprocess` repairs the failed chapters
there in place, and the single `fixate` pass splits every prepared chapter into budget-sized
parts (`translate.budget.maxChars` − reserves in mt.json; `MT_TRANSLATE_BUDGET_*` env
overrides), writing the body back with `---` separator lines. There is no JSONL sidecar and no
second source of truth; `@normalized` is read-only after phase 01. `translateChunks` reads
`@prepared-chunks` (`chapter://./chapters/prepared?split=chunks`), so each envelope is one
fixated part; it translates the parts and reassembles each chapter with a blank line between
them. Translation never splits or preprocesses the book: run `runner:fixate-chunks` (seed +
fixate; or the full `runner:preparation`) after changing the source, budget or
`MT_ONLY_CHAPTERS`. The seed writes through `@prepared-out` (`?prune=true`), so a narrowed
rerun removes stale prepared chapters; `preprocess` and `fixate` write through the non-pruning
`@prepared` alias so every chapter survives.
Titles are translated after the bodies (the paste needs the ru files) and land in the ru chapter
docs themselves; the `titles.json` of older runs is ignored and can be deleted.

`stats`, `split` and the preparation stages use bare `batch://` subflows: the package size
comes from `MT_BATCH_SIZE`, declared once on each default process (`100` here), so the stages
need no `?size=` query.

Phase 01 applies the junk filters (`filter://non-empty`, `filter://chapter-min-length`) inline
in the `stats` and `split` streams. The length filter resolves its threshold from env, mt.json,
or the core default before the first decision. Preparation never writes back: `seedPrepared` copies
`@normalized` into `@prepared` and every later repair stays there. `split` splits the chapters over
the stats threshold and renumbers the full book 1..N into
`chapters/normalized/chapter<N>.md` (`@normalized`). Each file opens with YAML frontmatter
(`number`, `language: en`, `title`) above the H1. The directory is always written — when nothing
is oversized it is a renumbered identity copy — so later phases read one static alias.

`stats` and `split` read `@book2` through the `chapter://` source: it recognises chapter files
(authored or normalized names), skips `index.md`/`plot.md` and stamps `meta.chapterNum`. `@book2`
itself is a `chapter://` alias, so every chapter stage reads the book through it directly; the
other chapter-source aliases in `mt.json` are `@ru-chapters`, `@normalized` and `@prepared*`.

`@book2` resolves to `chapter://../../books/book2`, two levels above this sample. Relative
waypoint paths anchor at the project root (the directory where `mt run` starts), so the alias
works only inside this repository. A copy of the sample elsewhere needs its own book data; see
[Waypoint paths](../../docs/guiding/adding-a-sample.md#waypoint-paths).

`quality` closes phase 01: for every normalized chapter it measures the CPU-only signals
(`words`, `bodyChars`, `ratioToMean` from the stats artefact under `@schema`, and the offline
`forbidden`/`structure`/`leaks`/`foreign`/`quotes`/`tokens` checks) and writes them to the
`chapters/schema/quality-signals.json` sidecar. It never checks spelling against names and never
rewrites a chapter, so `chapters/normalized/` stays a byte-stable copy of the renumbered source.
Phase 03's `quality` stage adds the proper-noun-aware `per1kTypos` value and derives
`chapters/schema/quality.json` from the collected rows; it no longer reads `stats.json` or the
chapter markdown frontmatter.

## Filtering example (`filter://`)

`pipelines/01-normalization.ts` exposes the keep/drop side of the engine on the same book as the
extra `cleanup` and `seriesFilter` exports: deterministic, offline, no LLM calls. Split and
renumbering stay in the same file's default process; the filter demos never join it.

- `cleanup` — `filter://non-empty` → `filter://chapter-min-length` → `.filter(cb)` → md. Empty,
  whitespace-only and stub chapters are dropped as values (counted and logged, never an error),
  so a dirty book degrades instead of failing the run.
- `seriesFilter` — the same cleanup, then `filter://series-filter` (the readable alias of
  `filter://chapter-longer-than-avg?factor=1.5`) → `chapters/filtered/series/`. The filter derives
  the 1.5x average from the cleaned stream itself, so it needs no stats artefact.

`filter://chapter-min-length` resolves its threshold highest priority first: env
`MT_MIN_CHAPTER_CHARS` → mt.json setting `filter.minChapterChars` → the core default
`DEFAULT_MIN_CHAPTER_CHARS` (200). A blank env or setting falls through. A present non-numeric,
non-integer or non-positive value fails in `prepare`, before the first decision. The sample has no
local threshold helper.

The builtins come from `@mt/filters`, imported at the top of the module: importing the package
registers every `filter://` name process-wide. The `mt` CLI and umbrella register them too; the
explicit import keeps this module self-contained when it is imported as a bare library module. Full
reference: [`docs/steering/filters.md`](../../docs/steering/filters.md).

Output lands under `chapters/filtered/` in the project root; fixtures and setups repoint it by
editing the `chapters` entry of `uris` in mt.json. On the stock
`book2` every chapter is healthy, so `cleanup` keeps all 21 and `seriesFilter` has nothing above the
threshold; `tests/filtering.test.ts` injects empty, stub and 3x-sized chapters to exercise the drops
and the oversized hand-off. `tests/split.test.ts` keeps stock book2 as an identity copy in
`chapters/normalized/` and proves the middle-3x fixture splits, renumbers every later chapter and
writes the full book.

## Slot git binding (`slots.git`)

No pipeline file in this sample mentions git. `mt.json` names one template module and the pipes
it wraps:

```json
"meta": { "slot": "main" },
"slots": {
  "git": { "from": "./slots/git.ts", "pipelines": ["*"], "exclude": [], "enabled": false }
}
```

`slots/git.ts` is the editable template `mt init` writes once. Its `git://?slot=main` endpoints
are holes: `loadRunnable()` fills each one with a matching pipe's real source/target and splices
the template's commit-message tool in before the target. The target then writes in place and, on
close, commits only that pipe's output root with `mt(<pipelineId>): …`. Pipes that end in a
subflow whose child owns the target (`summary`, `ner`, `glossary`, `glossaryIndex`,
`translateTitles`, `assemble`) have no root `.to()`, so they stay plain.

`enabled` is `false` in the shipped file: the sample's outputs are gitignored here, and turning
it on would make every sample run journal (or commit, for `chapters/filtered/`) into the
repository you are reading. `tests/slots-git.test.ts` copies the sample into a throwaway git repo,
flips the flag on and checks one scoped commit per pipe run, chained reads, and the
`.mt/history.jsonl` fallback outside a repository.

## How to run

```bash
pnpm install
MT_ALLOW_MOCK=1 pnpm run example   # all three phases, offline mock backend
pnpm run runner:normalization
pnpm run runner:preparation
pnpm run runner:translation
pnpm run runner:stats             # size artefact the split/filter stages read
pnpm run runner:quality-signals   # phase 01 quality sidecar (run-book stage `quality-signals`)
pnpm run runner:filter-cleanup    # filter:// demo: drop junk chapters
pnpm run runner:filter-series     # filter://series-filter → split
pnpm run runner:summary   # or one stage
pnpm run runner:fixate-chunks
pnpm run runner:chapters
pnpm run lint:parity      # standalone EN/RU line-parity table (fixated EN, else the book)
pnpm run check-llm        # which backend/model the pipes will use
pnpm run smoke:real       # opt-in real-model gate: one chapter, four stages
```

Run a subset while iterating:

```bash
MT_ONLY_CHAPTERS=1,2 pnpm run runner:chapters
MT_TRANSLATE_PROMPT_LOG=$PWD/.mt-translate-prompts.jsonl pnpm run runner:chapters
```

`llm.cache: true` serves a second identical `runner:chapters` from `.mt/cache`: the run
completes with no provider call. Export `MT_FORCE_CHAPTERS=1` to clear that response cache
first and measure a fresh chapters pass (an A/B); the run logs the clear. This is sample-local,
no CLI flag.

### Real model

```bash
# ollama on a remote GPU box
MT_LLM_TOOL=ollama \
MT_LLM_MODEL=gemma4:latest \
MT_OLLAMA_URL=http://127.0.0.1:11434/v1 \
pnpm run example

# or through the router
MT_LLM_TOOL=router MT_LLM_MODEL=openai/gpt-4o-mini pnpm run example
```

A full book is about 129 requests. On `openrouter-free` / `openrouter-pool`, the pre-flight
quota check reads `GET /api/v1/key` and refuses before the first chapter when the key pool is
short. Set `MT_QUOTA_EXPECTED_REQUESTS=129` (or chapters x requests per chapter) to check the
whole run; `MT_QUOTA_GUARD=0` skips the check.

Or put the same keys in `settings` of a gitignored `mt.local.json` (imported by `mt.json`):

```json
{
  "settings": {
    "llm.tool": "ollama",
    "llm.baseUrl": "http://127.0.0.1:11434/v1",
    "llm.model": "gemma4:latest"
  }
}
```

Backend resolution happens at invoke time, first match wins: an explicit `call` / `translate`
passed to a factory, then `MT_LLM_TOOL` / mt.json naming a real backend, then the process-level
mock installed by `installSampleMock`, then the factory default. `lib/llm.ts` keeps the sample
policy over `@mt/tools`: the free-model guard (`MT_ALLOW_PAID`) and the mock guard
(`MT_ALLOW_MOCK`, relaxed under `VITEST`), plus `modelEnvVar` / `gateLayer`. The scripted answers
and the install hook live in `lib/mock-llm.ts`; both files read the same `mt.json` (with its
imported `mt.local.json`).

Per-tool model overrides are available as `MT_LLM_MODEL_<TOOL>` or `settings["llm.model.<tool>"]`.

The endpoint can also come from a vault entry (`MT_LLM_USE` / `settings.llm.use` =
`vault://<entry>[/<model>]`). `mt run` searches this directory and its ancestors up to the git
top-level, so the entry can live in the repository's `.mt/vault.json`; it does not need to be
copied to `~/.mt/`. A `samples/sample2-practical/.mt/vault.json` would override the repository one.

### Real-model smoke gate

`pnpm run smoke:real` drives one chapter through the four LLM stages. It asserts the structural
invariants that mock tests miss: a non-empty summary under 25 % of the body, grounded entities,
the source line count and digits after preprocess, and 1:1 non-blank Cyrillic RU lines. The
default `pnpm test` skips the gate, and so does a `mock` backend, so neither uses the network.

```bash
MT_LLM_TOOL=ollama MT_LLM_MODEL=gemma4:latest MT_OLLAMA_URL=http://127.0.0.1:11434/v1 \
pnpm run smoke:real
```

## Outputs

```text
chapters/
├── ru/chapter<N>.md            # translated chapters (RU title pasted into the heading)
├── schema/chapter<N>.summary.md
├── filtered/cleanup/           # chapters kept by the filter:// cleanup demo
├── filtered/series/            # only oversized chapters
├── normalized/chapter<N>.md    # canonical renumbered book (@normalized)
├── prepared/chapter<N>.md      # working copy: seed → preprocess → fixated chunks
├── glossary.json               # edit by hand, re-runs keep your edits
└── book/{book.md,book.json}    # assembled book + TOC/warnings
```

## How to clean up

```bash
pnpm run cleanup                              # counts every target, then refuses if anything is worth keeping
pnpm run cleanup -- --dry-run                 # print the blast radius, delete nothing
pnpm run cleanup -- --force                   # remove the generated artefacts
pnpm run cleanup -- --keep-glossary --force   # also preserve chapters/glossary.json
```

The script never deletes `runs/` (the backups are the only evidence of past runs) or
`chapters/names.json`, and it refuses outright while a live run holds `.mt/run.lock` — a lock left
by a crashed run is ignored. Without `--force` it exits 1 once `chapters/book/`, `chapters/ru/` or
`runs/` hold files, after printing the file count of every target it would have taken.

## How the tests work

```bash
pnpm run test
```

`fileParallelism: false` keeps the shared `chapters/` directory stable. Each phase and every
non-trivial stage has an integration test; the translation test runs `summary` + `glossary` first
and asserts the prompt log, line parity, titles and the standalone parity linter. Every test forces
`MT_LLM_TOOL=mock`; the spawned runs inherit `VITEST`, which the mock guard accepts.
