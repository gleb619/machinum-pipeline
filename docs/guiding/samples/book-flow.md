# sample2-practical book flow

> Part of [the samples guide](../samples.md).

`pnpm run runner` runs three phase processes in dependency order:

| Phase | Entry point | Stages | Artefacts |
|---|---|---|---|
| Normalization | `pipelines/01-normalization.ts` | `stats` → `split` → `quality` | `schema/stats.json`, `schema/quality-signals.json`, `chapters/normalized/` byte-stable |
| Preparation | `pipelines/03-preparation.ts` | `summary` → `ner` → `vocabulary` → `glossary` → `glossary-index` → `quality` → `seed-prepared` → `preprocess` → `fixate` | summaries, entities, vocabulary, glossary, index, quality verdict (+ `per1kTypos` from the sidecar), `chapters/prepared/` working copy (seed → repairs → fixated chunks) |
| Translation | `pipelines/04-translation.ts` | `translate-chunks` → `translate-titles` → `assemble` | `chapters/ru/`, `chapters/book/` |

Each phase file exports every stage as a named pipeline (`--pipeline <export>`), so one stage can
still be run alone (`pnpm run runner:summary`, `pnpm run runner:chapters`, …). Every stage writes
one artefact under `chapters/`; later phases read the earlier artefacts, so the phase order is
part of the contract (`split` and phase 01's `quality` read `schema/stats.json`; phase 03's
`quality` writes `schema/quality.json` from the `schema/quality-signals.json` sidecar, `preprocess`
reads it).

| Stage export | Artefact | Backend |
|---|---|---|
| `01-normalization.ts#stats` | `chapters/schema/stats.json` (junk filters inline in the stream) | CPU |
| `01-normalization.ts#split` | `chapters/normalized/chapter<N>.md` — the full renumbered book, an identity copy when nothing is oversized (`@normalized`) | CPU |
| `01-normalization.ts#quality` | `chapters/schema/quality-signals.json`: `words`, `bodyChars`, `ratioToMean` from the stats mean, and the offline signals (no proper-noun typo pass yet); the chapter files stay untouched | CPU |
| `03-preparation.ts#summary` | `chapters/schema/chapter<N>.summary.md` | LLM |
| `03-preparation.ts#ner` | `chapters/schema/entities.json` + `chapters/schema/chapter<N>.entities.json` | LLM |
| `03-preparation.ts#vocabulary` | `chapters/schema/vocabulary.json` | CPU |
| `03-preparation.ts#glossary` | `chapters/glossary.json` | LLM |
| `03-preparation.ts#glossaryIndex` | `chapters/glossary-index.json` | CPU |
| `03-preparation.ts#quality` | adds `per1kTypos` to the collected rows, then `chapters/schema/quality.json` (verdict `translate` or `preprocess`) | CPU |
| `03-preparation.ts#seedPrepared` | byte-identical copy of `@normalized` into `chapters/prepared/chapter<N>.md` through the pruning `@prepared-out` alias | CPU |
| `03-preparation.ts#preprocess` | repaired chapters written back into `@prepared` (copy-on-write) + `chapters/schema/preprocess-report.json` | LLM (only on the `preprocess` branch; a `translate` verdict makes it a no-op) |
| `03-preparation.ts#fixate` | budget-sized `---` chunk boundaries written into every prepared chapter in one pass over `@prepared` | CPU |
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
