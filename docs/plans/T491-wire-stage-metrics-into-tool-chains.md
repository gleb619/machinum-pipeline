# T491 — wire stageMetricsInterceptor into the tool stage chains

Status: **Planned**. Internal change in `@mt/tools`; no public API change (see the verified facts).

## Keywords

Keywords: stageMetricsInterceptor,toolStageChain,wrap,defineStage,stage metrics,stepType,packages/tools/src/core/stage-chain.ts,packages/tools/src/modification,md-formatter,to-markdown,chapter-doc,proofread,book-compiler,analyze-outputs,translate-outputs,chapter-translator,browser-translate

## Goal

Every built-in tool that runs its phases as a stage chain records its own per-stage metrics rows.
Today the modification family's chains are plain `wrap()` chains with no interceptor, so the phases
inside a tool are invisible in the run's metrics: a slow `format` or `call` stage shows up as one
opaque tool row. Each chain must self-record one `stepType: 'stage'` row per stage.

## Verified facts

- `toolStageChain` (`packages/tools/src/core/stage-chain.ts:25`) builds the chain, attaches
  `stageMetricsInterceptor` to `ctx.run.metrics` and is a no-op when the context carries no
  recorder. The chain is built per invoke on purpose: interceptors live on the chain object, so a
  chain shared by every invoke would accumulate every run's identity into every stage event.
- The normalization family already does this (`normalization/token-splitter.ts:176`,
  `normalization/chapter-split.ts:198`, `normalization/text-splitter.ts:276`), and the tool chains
  added by T486 do it too (`modification/book-outputs.ts`, `modification/preprocess.ts`,
  `modification/schema-doc.ts`, `modification/batch-title-translator.ts`,
  `modification/git-tools.ts`). Those are not in scope.
- The modification family still builds module-level `wrap()` chains that no interceptor touches:

  | File | Chain const |
  |---|---|
  | `modification/md-formatter.ts:203` | `mdFormatterChain` |
  | `modification/to-markdown.ts:101` | `toMarkdownChain` |
  | `modification/chapter-doc.ts:414`, `:488` | `chapterDocBuildChain`, `chapterDocEmitChain` |
  | `modification/proofread.ts:340` | `proofreadVariantChain` |
  | `modification/book-compiler.ts:433`, `:473` | `bookCompilerBuildChain`, `bookCompilerValidateChain` |
  | `modification/analyze-outputs.ts:120` | `analyzeOutputsChain` |
  | `modification/translate-outputs.ts:173` | `translateOutputsChain` |
  | `modification/chapter-translator.ts:266`, `:447`, `:508` | `titleAssembleChain`, `paragraphTranslateChain`, `paragraphAssembleChain` |
  | `modification/browser-translate/tool.ts:159` | `browserTranslateChain` |

- No importer outside the defining module uses those 13 consts: a grep over `packages/`, `samples/`
  and `scripts/` finds only the defining file's own `invoke`. `@mt/tools` is `private` and exports
  only its barrel (`packages/tools/package.json`), and the barrel
  (`packages/tools/src/exports/modification.ts`) lists none of them. `packages/mt` re-exports the
  barrel through its `./tools` entry point, so it does not carry them either. Removing the consts
  therefore changes no public API.
- The steering doc (`docs/steering/tools.md`, "Staging built-in tools") already prescribes
  `toolStageChain` per invoke; the modification family is the part that drifted from it.

## Steps

- [ ] In each of the nine files above, drop the module-level `wrap(...)` const and build the chain
  per invoke with `toolStageChain<In, Out, ToolContext>('<same chain name>', ctx, env.id, ...stages)`.
  Keep the chain name identical to the old const name, so the recorded chain label does not change.
- [ ] Keep the stage values module level (they are immutable values), and delete the now-unused
  chain consts. The `invoke` bodies keep their payloads: a chain whose payload is not the exchange
  (`mdFormatterChain({ env, defaults }, ctx)`) keeps that payload and passes `env.id` as the
  exchange id.
- [ ] Add `packages/tools/src/modification/staged-metrics.test.ts`: a metrics harness that captures
  `MetricsEvent` (the shape of `packages/tools/src/core/stage-chain.test.ts:7`) and one case per
  converted chain. Each case asserts one `stepType: 'stage'` event per stage, the expected
  `stagePath` (chain name plus stage names) in order, and `outcome: 'ok'`.
- [ ] Update `docs/steering/tools.md`: the "Staged:" list must name the modification tools, and the
  section must say that these chains record their own per-stage metrics.
- [ ] Run the gates: `pnpm --filter=@mt/tools exec vitest run src/modification`,
  `pnpm --filter=@mt/tools exec vitest run src/modification/staged-metrics.test.ts`,
  `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Register the interceptor on the shared chain const | Interceptors live on the chain object, so a shared chain would record every stage of every run with a stale identity. |
| Keep the chain consts and add a second chain for the metrics | The exported const would no longer be the tool's chain; any caller intercepting it would see nothing. It is dead weight with no importer. |
| Wire the metrics in `wrap()` itself | `wrap()` is core API used by pipelines and by the LLM gate; a recorder there would need a context the chain does not have. |

## Done when

- Every chain listed above records one `stepType: 'stage'` event per stage; the new test sees the
  expected `stagePath` in order.
- The tool outputs are unchanged: the existing modification tests pass without edits.
- `git diff packages/tools/src/exports/` is empty and no other module imports the removed consts.
- `pnpm --filter=@mt/tools exec vitest run src/modification` exits 0.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 50m
Estimated: 13m18s
<!-- provenance: row=36116250e612 -->
