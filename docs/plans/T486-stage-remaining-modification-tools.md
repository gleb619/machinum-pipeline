# T486 — Stage the remaining multi-phase modification tools

Status: **Planned**. Internal refactor inside `@mt/tools` (no public API change: no new exports).

## Keywords

Keywords: stage chain,toolStageChain,defineStage,wrap,packages/tools/src/modification,book-outputs,preprocess,schema-doc,batch-title-translator,git-tools,stat-translate-dict,docs/steering/tools.md

## Goal

Every built-in modification tool whose `invoke` runs two or more sequential phases runs those phases
as named `defineStage()` stages inside a `toolStageChain()` chain. Each phase then lands its own
`stepType: 'stage'` metric row, so a slow or failing phase inside a tool is visible instead of
hidden behind one tool-level row. Outputs, ordering and error identities stay exactly as they are.

## Verified facts

- The convention is already documented in `docs/steering/tools.md` ("Staging built-in tools"):
  build the chain **per invoke** with `toolStageChain()` from `packages/tools/src/core/stage-chain.ts`,
  keep the stage values immutable and built once, never exit early from a stage (a flag in the
  payload carries the decision forward).
- `toolStageChain` attaches `stageMetricsInterceptor` to `ctx.run.metrics` and is a no-op when the
  context carries no recorder. It rethrows an error that carries `retryable`, `feedback` or `status`
  unchanged (`packages/tools/src/core/stage-chain.ts:64`), so `LineParityError` and the retryable
  `LlmError` keep their identity and the engine's retry policy still applies.
- Already staged in the modification family: `md-formatter`, `to-markdown`, `chapter-doc`, `proofread`,
  `book-compiler`, `analyze-outputs`, `translate-outputs`, `chapter-translator`, `browser-translate`.
- `stat-translate-dict` is **not** a candidate. It is an LLM gate (`createLlmGate`) and the gate
  factory already runs the slots `prepare` -> `fit` -> `call` -> `parse` -> `emit` as one `wrap()`
  chain (`packages/tools/src/core/llm-gate/factory.ts:22`). Only its `emit` slot adds an `outFile`
  write. The row premise "still have plain invokes" does not hold for this file.
- The remaining plain invokes, with the phases each one runs:

  | File | Tool | Phases |
  |---|---|---|
  | `modification/book-outputs.ts` | `write-summaries` | collect chapters + summary variables, compose per-chapter title and bullets, emit the write intents |
  | `modification/book-outputs.ts` | `write-titles` | collect chapters + translated titles, compose the titles map, emit the write intent |
  | `modification/book-outputs.ts` | `tag-with-glossary` | resolve the chapters dir, load the glossary, tag the item(s) |
  | `modification/preprocess.ts` | `preprocess-chapter` | read the gate plan, decide whether the chapter needs work, resolve the LLM backend and the glossary, clean the text, record the row |
  | `modification/preprocess.ts` | `write-preprocess-report` | read the gate plan, collect the batch rows, aggregate the counters, emit the report |
  | `modification/schema-doc.ts` | `schema-doc-build` | collect the variables, compose the envelope, render the markdown, record the item |
  | `modification/batch-title-translator.ts` | `batch-title-translator` | collect the titles, load the reused titles, build the prompt, call the LLM, parse the reply, lint the parity, assemble the output |
  | `modification/git-tools.ts` | `git-stage` | verify the repository, stage the paths, count the staged files, record the meta |
  | `modification/git-tools.ts` | `git-reset` | verify the repository, run the reset, record the meta |
  | `modification/git-tools.ts` | `git-commit` | verify the repository, stage, read the status, resolve the message, commit, record the meta |

- Single-phase tools stay untouched: `write-glossary`, `sort-chapters`, `summary-writer` (glue over
  two tools), `apply-preprocess-row`, `emit-clean-chapter`, `schema-doc-emit`.
- `packages/tools/src/exports/modification.ts` re-exports `book-outputs.js`, `preprocess.js` and
  `batch-title-translator.js` with `export *`. A new `export` in those modules would change the
  public API of `@mt/tools`, so the stage values and the chain consts stay module-local.

## Steps

- [ ] `modification/book-outputs.ts`: stage `write-summaries` (`collect` -> `compose` -> `emit`),
  `write-titles` (`collect` -> `compose` -> `emit`) and `tag-with-glossary` (`resolve` -> `load` ->
  `tag`). The batch loop that today runs inside one `forEach` becomes the `compose` stage.
- [ ] `modification/preprocess.ts`: stage `preprocess-chapter` (`plan` -> `decide` -> `llm` ->
  `clean` -> `record`) and `write-preprocess-report` (`plan` -> `collect` -> `aggregate` -> `emit`).
  The "the gate does not need work" branch becomes a flag in the payload, not an early return.
  `preprocessText` keeps its exported signature and behaviour.
- [ ] `modification/schema-doc.ts`: stage `schema-doc-build` (`collect` -> `compose` -> `render` ->
  `record`).
- [ ] `modification/batch-title-translator.ts`: stage `batch-title-translator` (`collect` -> `reuse`
  -> `prompt` -> `call` -> `parse` -> `lint` -> `assemble`). "No title is missing" becomes a flag in
  the payload so the `prompt`, `call`, `parse` and `lint` stages still run and pass the payload on.
  The `LlmError` and `LineParityError` throws keep their identity and their `retryable` flag.
- [ ] `modification/git-tools.ts`: stage `git-stage` (`verify` -> `stage` -> `count` -> `record`),
  `git-reset` (`verify` -> `reset` -> `record`) and `git-commit` (`verify` -> `stage` -> `status` ->
  `message` -> `commit` -> `record`). "Nothing to commit" becomes a flag in the payload, so the
  `commit` stage skips the git call without ending the chain.
- [ ] Every chain is built per invoke with
  `toolStageChain<In, Out, ToolContext>('<tool-name>', ctx, env.id, ...stages)`; the stage values
  are built once at module or factory scope. No stage value and no chain const is exported.
- [ ] Add `packages/tools/src/modification/staged-tools.test.ts`: a metrics harness that captures
  `MetricsEvent` (the shape of `packages/tools/src/core/stage-chain.test.ts:7`) and one case per
  staged tool. Each case asserts the recorded `stepType: 'stage'` events carry the expected
  `stagePath` in order with `outcome: 'ok'`, and that the tool output is unchanged.
- [ ] Update the "Staged:" list in `docs/steering/tools.md` with the newly staged tools.
- [ ] Run the gates: `pnpm --filter=@mt/tools exec vitest run src/modification` and
  `pnpm --filter=@mt/tools exec vitest run src/modification/staged-tools.test.ts`,
  `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Stage `stat-translate-dict` too | Its phases already run as the gate's `prepare` -> `fit` -> `call` -> `parse` -> `emit` chain. A second chain around it would double-count the LLM call. |
| Export the chains so callers can intercept them | `export *` in the package barrel would turn them into public API. The per-stage metrics row already gives the observability the staging is for. |
| Cache one chain on the tool | Interceptors live on the chain object, so a cached chain mixes every run's identity into every stage event. The chain is built per invoke. |
| Keep the early returns of the current code | A stage that returns early skips the rest of the chain, so the stages after it never record a row. A flag in the payload keeps every stage visible. |
| Replace `toolStageChain` with a plain `wrap` chain | A plain chain wraps a domain error in `StageError`, which replaces the `LineParityError` identity the batch-title tests assert. |

## Done when

- Every tool in the table above runs its phases as named stages; the new test sees one
  `stepType: 'stage'` event per stage, with the expected `stagePath`, in order.
- The tool outputs are unchanged: the existing modification tests pass without edits.
- `git diff packages/tools/src/exports/` is empty and no module in the table gained an `export`.
- `pnpm --filter=@mt/tools exec vitest run src/modification` exits 0.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 60m
Estimated: 17m56s
<!-- provenance: row=fb4f42a3e935 -->
