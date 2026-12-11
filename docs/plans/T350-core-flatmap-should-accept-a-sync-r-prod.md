# T350 — core: flatMap should accept a sync R[] producer

Status: **Approved by the user on 2026-12-11** (API-change gate cleared: `flatMap` is a public DSL op).

## Keywords

Keywords: flatMap, packages/core/src/dsl/builder.ts, PipelineBuilder, definePipeline, samples/sample1-tutorial/pipelines, docs/steering/core.md, docs/SKILL.md

## Goal

`PipelineBuilder.flatMap` accepts only an async producer. The signature `flatMap<R>(fn: (item: I) => Promise<R[]>)` forces an `async (x) => f(x)` wrapper at every sync site. The plan widens the accepted return type to `R[] | Promise<R[]>`.

The runner needs no change. `packages/core/src/engine/runner/streams.ts` awaits the producer result, so a plain array already works at runtime. The change is a type-level widening only.

The change is backward compatible. Every producer that compiles today still compiles.

## Problem

The board row names `dsl.ts:489`. The code moved. The signature now lives at `packages/core/src/dsl/builder.ts:268`.

Call sites that pay the wrapper tax: `samples/sample1-tutorial/pipelines/pipe01-beginning.ts` (4 sites), `pipe05-chunks-ladder.ts` (3 sites), `pipe08-translate-mock.ts`, `pipe13-slots.ts`. Each wrapper adds an `async` keyword to a function that returns an array.

## Steps

- [x] Measure the defect. Write a scratch file that calls `.flatMap((item) => [item])` and run `pnpm --filter=@mt/core exec tsc -p . --noEmit`. Expect a type error on the sync producer.
- [x] Widen the signature in `packages/core/src/dsl/builder.ts` to `flatMap<R>(fn: (item: I) => R[] | Promise<R[]>): PipelineBuilder<R, O>`.
- [x] Keep the runner untouched. `packages/core/src/engine/runner/streams.ts` awaits the producer result already. The runner keeps its `await fn(item)` call — only the `config.fn` cast widened to `unknown[] | Promise<unknown[]>` so the type matches the new contract. No behavior change.
- [x] Add a test in `packages/core/tests/` that runs one pipeline with a sync producer and one with an async producer. Assert the same output envelopes in both runs.
- [x] Drop the `async` wrapper at the sample call sites whose producer is sync. Leave the async producers alone.
- [x] Update `docs/SKILL.md` for the changed DSL op. Bump `skill-version`, run `pnpm --filter=@mt/cli gen:skill`, and verify `mt skill` matches.
- [x] Widen the Monaco fallback typings in `packages/components/src/panes/editor-typings.ts` — it mirrors the core DSL shape, so it must accept the sync producer too.
- [x] Run the gates: `pnpm exec biome ci . && pnpm typecheck && pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Two overloads, one sync and one async | Type inference picks the wrong overload for a union return. One widened signature infers correctly. |
| Change the runner to reject promises | Breaks every async producer. The runner awaits both shapes already. |
| Widen the type and drop the sample wrappers | Accepted. The sample cleanup is a separate optional slice if it grows the diff. |

## Done when

- `pnpm --filter=@mt/core exec tsc -p . --noEmit` exits 0 for a pipeline that calls `.flatMap((item) => [item])`.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.
- `pnpm --filter=@mt/cli exec vitest run tests/commands/skill.test.ts` exits 0 after the `docs/SKILL.md` update.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## API-change gate

The row comes from `docs/plans/chapter-input-source.md`, which states that T350 "Needs the same API-change gate as this slice".

`flatMap` is a public DSL op. CLAUDE.md requires a design under `docs/plans/` and explicit user approval before implementation. This document is the design. The user approved the change on 2026-12-11.
<!-- provenance: row=d665115662e7 -->
