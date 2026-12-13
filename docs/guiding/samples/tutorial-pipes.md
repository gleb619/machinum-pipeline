# Tutorial pipe map

> Part of [the samples guide](../samples.md).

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
| `pipe13-slots.ts` | Slot template: `definePipeline(config, gitPipe)` runs a plain `range://` → `md://` pipe inside a git flow (message tool + in-place, pathspec-scoped commit on close) |
| `pipe14-error-policies.ts` | `onError` policies: one plain tool rejects a marker item, `skip-item` logs the drop and lets the siblings through (`done`), `fail-run` aborts the same stream (`failed`), `dead-letter` appends the envelope + error to `dead-letter.jsonl` and still finishes (`done`) |

Integration tests live under `samples/*/tests/` and are part of the pre-merge gate
(see [change-workflow.md](../../change-workflow.md)). Both samples use `fileParallelism: false`
because pipes share the sample directory.
