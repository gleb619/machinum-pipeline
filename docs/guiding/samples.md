# Samples

Two runnable samples cover the feature set. All live in the pnpm workspace and double as integration tests:

- `sample1-tutorial` — tutorial/showcase of the project's human-facing features: numbered
  pipes (no pipe11), a generated `input/` dir, demo data. Runs against `books/book1` plus deterministic lorem-ipsum fixtures;
  it is not a real full book run.
- `sample2-practical` — the real pipeline: processes `books/book2` (21 chapters) end-to-end
  (extract, glossary, summarize, translate, `bookCompiler` → `book://`).

| Sample | Path | What it demonstrates |
|---|---|---|
| sample1-tutorial | `samples/sample1-tutorial` | Numbered pipes (01-10, 12-15), simple → complex: `from → use → to`, HTTP source + URI aliases + a custom waypoint, multi-tool chains/subflows/batch, `.fork()` branches, chunking + the structure ladder, stop/resume, normalize + analyze (summaries/glossary/`<term>` tagging), line-by-line EN→RU translation with parity lint, the LLM tool gallery, the secret-backend demo, and the offline search index (`pipe15`: `extract-search-doc` + `build-search-index` fold `jsonl://` chapters or `events://` run events into `.mt/index/search.json`, queried via `GET /api/search`; see [search-index.md](search-index.md)). Input: `books/book1` plus deterministic lorem-ipsum fixtures. |
| sample2-practical | `samples/sample2-practical` | Real book translation prep against `books/book2` (21 chapters): extract EN chapters, batch-translate titles, extract a glossary, summarize each chapter for context, translate the body line by line with parity lint, and assemble the result with `bookCompiler` → `book://`. Output under `chapters/ru/` and `chapters/book/`. |

`sample2-practical` keeps only sample-specific glue in `lib/` (LLM/mock configuration and
`books/book2` paths). Every reusable stage — stats, split, quality gate, glossary index,
vocabulary, entities, output emitters, preprocess, batch titles, LLM picker — comes from
[`@mt/tools`](../../packages/tools/), so the next book project imports the package
instead of copying `lib/`.

Adding a new sample: see [adding-a-sample.md](adding-a-sample.md).

## Sections

- [book-flow](samples/book-flow.md) — the `sample2-practical` phase processes, stage table,
  chunk-based body flow and glossary ordering
- [environment](samples/environment.md) — slot git binding, environment knobs, the free-model
  request budget and the LLM backend
- [tutorial-pipes](samples/tutorial-pipes.md) — the `sample1-tutorial` pipe map, one lesson per pipe
- [running](samples/running.md) — running a sample, comparing two runs, preference pairs for
  training and manual packed-local runs
