# sample1-tutorial — numbered pipes, simple → complex

A guided tour of `mt`: every pipe is a real, runnable TypeScript module, and the files form a
learning ladder. It consolidates the former `sample0`–`sample5` demos: HTTP ingestion, waypoints,
multi-tool chains, subflows, batch subflows, forks, the structure ladder, stop/resume, normalize/analyze,
line-by-line translation, the LLM tool gallery, the secret-backend demo, and the offline search index.

## What you will learn

| Pipe | Lesson |
|---|---|
| `pipe01-beginning.ts` | Minimal `from → use → to`; shipped tools; typed chapter trees; `statFreq`; `console://` |
| `pipe02-waypoints.ts` | `hs://` HTTP source, URI aliases (`@en`, `@ru`), a sample-owned `my-target://` scheme |
| `pipe03-tools-multitool.ts` | Long tool chain, batch subflow (`.subflow('batch://?size=5', pipe)` with `batch://` views), `.subflow(...)` composition |
| `pipe04-forks.ts` | `.fork('chapter-views', [three branches])` with isolated envelopes and per-branch files; plus a named-event publisher/subscriber pair (`emit://` → `events://`, `eventsSuite`, `--pipeline eventsSuite`) |
| `pipe05-chunks-ladder.ts` | `chunkSplit`, separator reuse, structure ladder (`chunks` → `paragraphs` → `lines` → `words` / `tokens`), series split, tree mutation |
| `pipe06-stop-resume.ts` | Ctrl-C pause, latch files, `mt resume` without duplicate JSONL lines; lifecycle logger via the `events://` source (`stopResumeLifecycleSuite`, `--pipeline stopResumeLifecycleSuite`) |
| `pipe07-normalize-analyze.ts` | Raw `{key,value}` JSONL → clean markdown → summaries, glossary, relation graph, `<term>` tagging |
| `pipe08-translate-mock.ts` | Glossary-aware EN→RU titles + body, parity lint, plain/xml/properties modes, generic title/paragraph translators |
| `pipe09-llm-tools.ts` | One tiny pipeline per LLM tool (summary, notes, entities, NER, vocabulary, metadata, schema, typo-fix, glossary, statdata, stat-dict-translate, proofread) |
| `pipe10-secrets.ts` | Vault ref resolution with the built-in `secrets:` backend (key length only, never the key) |
| `pipe12-filters.ts` | `filter://` steps: a named builtin (`.subflow('filter://odd')`), the `.filter()` inline sugar, and a `pipe()` child with `filter://gt/3` |
| `pipe13-slots.ts` | Slot template: `definePipeline(config, gitPipe)` runs a plain pipe inside a git flow (message tool + in-place scoped commit) |
| `pipe14-error-policies.ts` | `onError` policies on one deterministic tool failure: `skip-item` drops the poisoned item and finishes `done`, `fail-run` aborts the same stream, `dead-letter` drops it into `.mt/runs/<id>/dead-letter.jsonl` and still finishes `done` |
| `pipe15-search-index.ts` | Offline search index: `extract-search-doc` + a `batch://` child running `build-search-index` fold `input/search-chapters.jsonl` (default export) or `events://chapReceived` (`searchLive`, `--pipeline searchLive`) into `.mt/index/search.json`; the test queries it via `GET /api/search`. Index format and querying: [docs/guiding/search-index.md](../../docs/guiding/search-index.md) |

Numbering has a deliberate gap: there is no `pipe11` (the git-persist demo was dropped; git history keeps it).

Everything runs offline: the default LLM backend is `mock`. The lorem-ipsum fixtures are generated
by `src/prepare-input.ts` into `input/`; the HTTP pipe and the gallery read the real `books/book1`
chapters in place (`chapter://../../books/book1`), only the typo-fix input is a generated copy.

## Filter example

`pipelines/pipe12-filters.ts` is the smallest filter walkthrough: a `range://1..10` source,
`.subflow('filter://odd')` for a named builtin, `.filter((ex) => …)` for the inline predicate
form, and a `pipe()` child that applies `filter://gt/3` before the `md://` target. It also shows
the `import '@mt/filters'` side-effect import — `mt run` registers the builtins itself, and the
explicit import keeps the module self-contained. Run it with `pnpm run runner:12`; the full filter API, semantics and the
builtin catalogue live in [docs/steering/filters.md](../../docs/steering/filters.md).

## Slot example

`pipelines/pipe13-slots.ts` shows the explicit slot form: the host writes plain `range://` →
`md://` steps and knows nothing about git, while `definePipeline(config, gitPipe)` fills the
template's `git://?slot=main` holes with the host endpoints and adds the commit-message tool plus
the in-place, pathspec-scoped commit on close. `mt.json` can bind the same template to every pipe
instead (`slots.git`, no source change — see `sample2-practical`). `chapters/slots.md` is
gitignored here, so a run inside the checkout journals to `.mt/history.jsonl` instead of
committing; run the pipe from a throwaway git repo to see one commit per run. `pnpm run runner:13`
runs it; the test does the throwaway-repo variant.

## Error policy example

`pipelines/pipe14-error-policies.ts` is the `onError` walkthrough: a `range://1..6` stream into one
plain tool that rejects item 4 deterministically (no LLM, no flaky mock). The default export runs it
with `.use(tool, { onError: 'skip-item' })` — the engine logs the drop, the siblings continue, and
the run ends `done` with five lines in the jsonl; the `failRunPipeline` export leaves `onError` at
its default, so the same failure aborts the stream and the run ends `failed`. The `deadLetterPipeline`
export drops the item the same way but first appends its envelope and error to
`.mt/runs/<id>/dead-letter.jsonl` — the run still ends `done`. `pnpm run runner:14` runs the skip
variant; the test asserts all three. Policy merge order and the `dead-letter` entry shape:
[docs/steering/core/retry.md](../../docs/steering/core/retry.md).

## Directory layout

```text
samples/sample1-tutorial/
├── pipelines/pipe01-…pipe15-….ts   # the lesson
├── lib/                            # fixtures, LLM pick, report/translate helpers
├── waypoints/my-target.ts          # sample-owned URI scheme
├── input/                          # generated lorem-ipsum + typo chapter (gitignored) + committed glossary
├── chapters/                       # pipe output (gitignored)
├── src/prepare-input.ts            # writes input/
├── src/run-all.ts                  # runs every runner:NN
├── src/markdown-stats-cli.ts       # `runToolCli` bin (UC011)
├── src/simulate-book1.ts           # client of pipe02's HTTP source
└── tests/                          # one test file per pipe
```

## How to run

```bash
pnpm install
pnpm run example           # prepare fixtures + run the non-interactive pipes (02 and 06 are skipped)
pnpm run runner:01         # one pipe
pnpm run runner:05
```

Pipe 02 needs two terminals:

```bash
pnpm run runner:02         # waits for POSTs on http://localhost:9877
pnpm run simulate          # posts three chapters of books/book1
```

Pipe 10 needs a secrets store first; `tests/pipe10-secrets.test.ts` shows the sequence
(`mt vault secrets-add demo-secrets --secret …`, then `MT_VAULT=./vault.secrets.json mt run
./pipelines/pipe10-secrets.ts`). The result lands in `chapters/secrets-demo.jsonl`.

Use a real model for any LLM pipe by setting `MT_LLM_TOOL` (`ollama` | `router` |
`openrouter-free` | `openrouter-pool`) and `MT_LLM_MODEL`. `mt.json` is the file fallback; the
gitignored `mt.local.json` (imported by `mt.json`) can hold local settings.

## How to clean up

```bash
pnpm run cleanup
```

## How the tests work

```bash
pnpm run test
```

Vitest runs with `fileParallelism: false` because most pipes share the sample directory. Every pipe
has at least one integration test; the HTTP test spawns the run and posts `books/book1` chapters,
the stop/resume test sends SIGINT and resumes, and the translation tests assert the prompt log
(`MT_TRANSLATE_PROMPT_LOG`) so glossary and summary injection are checked, not only the output.

A test file that would otherwise fight over the same fixtures runs in a private project root
(`privateProject()` in `tests/helpers.ts`): the throwaway directory carries its own `mt.json` URI
aliases, so `mt run` puts `input/`, `chapters/` and the `.mt/` tree there instead of into the
shared sample folders it would otherwise delete mid-suite. pipe02 (HTTP → JSONL → chapters) and
pipe07 (normalize → analyze) both end in `chapters/en`, so pipe07 moved out and the two no longer
depend on each other's run order.
