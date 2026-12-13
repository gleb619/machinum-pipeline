# T360 — Dedupe tool resolution: cli find-tool vs mcp private helpers

Status: **Approved by the user on 2026-12-13** (API-change gate cleared: new public exports in `@mt/core`).

## Keywords

Keywords: toolsOf, isTool, ToolMatch, listToolMatches, listToolNames, findTool, findToolStep, packages/core/src/tool-resolution.ts, packages/cli/src/utils/find-tool.ts, packages/webui/server/utils/find-tool.ts, packages/mcp/src/handlers/util.ts, packages/core/src/index.ts

## Goal

One implementation of tool resolution, hosted in `@mt/core` and shared by cli, webui and mcp.

Today four copies exist:

- `packages/cli/src/utils/find-tool.ts` — private `isPipeline`, `isTool`, flat `toolsOf`, plus `listToolNames`, `listToolMatches`, `findTool`.
- `packages/webui/server/utils/find-tool.ts` — exported `isPipeline`, private `isTool`, nested-aware `toolsOf` (walks subflow/split/batch/fork children), `findToolStep`.
- `packages/mcp/src/handlers/util.ts` — exported `isPipeline`, `isTool`, flat `toolsOf`.
- `packages/core/src/dsl/pipeline-utils.ts` — `isPipeline`, already public via `packages/core/src/index.ts:380`.

The webui copy states it duplicates the cli helper because the import layers forbid `webui/` -> `cli/`. `@mt/core` is the only package all three may import, so the shared implementation lands there.

## Verified findings

- The webui walker descends into nested children; the cli and mcp walkers collect only top-level `tool` steps. The user chose the nested-aware walker as the shared implementation on 2026-12-13.
- `@mt/core` already exports `isPipeline`. The local `isPipeline` copies in cli, webui and mcp are redundant.
- No test covers any of these helpers (codegraph reports "no covering tests found" for every one). This slice adds the first one.
- `packages/mcp/src/handlers/invoke.ts` has its own `findDeclaredTools` scanner that mirrors `listToolMatches`; it must call the core function instead.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 60m
Estimated: 16m57s

## Steps

- [ ] Add `packages/core/src/tool-resolution.ts` exporting `isTool`, `toolsOf` (nested-aware), `ToolMatch`, `listToolMatches`, `listToolNames` and `findTool`. Reuse the existing `isPipeline` from `packages/core/src/dsl/pipeline-utils.ts`; do not add a second copy of it.
- [ ] Export the new symbols from `packages/core/src/index.ts`.
- [ ] Delete `packages/cli/src/utils/find-tool.ts`. Re-point `packages/cli/src/commands/tool.ts` and `packages/cli/src/commands/tools.ts` at `@mt/core`.
- [ ] Delete the private `isPipeline`, `isTool` and `toolsOf` from `packages/mcp/src/handlers/util.ts`. Re-point `packages/mcp/src/handlers/invoke.ts` at `@mt/core`, including `findDeclaredTools`, which must reuse `listToolMatches`.
- [ ] Delete the duplicated helpers from `packages/webui/server/utils/find-tool.ts`. Keep `findToolStep` there — it needs the webui-local `withProjectRootEnv` — but build it on the core `toolsOf` and `isPipeline`.
- [ ] Add `packages/core/tests/tool-resolution.test.ts`: one pipeline with a top-level tool step, one with a tool step inside a `subflow` child, one with the same tool name in two pipelines. Assert `toolsOf` finds the nested tool, `listToolMatches` returns one match per (pipeline, tool) pair sorted by tool name then pipeline id, and `findTool` throws on an ambiguous name.
- [ ] Measure the catalogue delta: capture `pnpm tools` before and after the change. Every added row must be a tool reachable only through a nested subflow. Record the diff in the commit message.
- [ ] Run the gates: `pnpm exec biome ci . && pnpm typecheck && pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Keep the flat walker and add a second nested one | Two public functions keep the duplication the row asks to remove. |
| Host the shared code in `webui/` | cli and mcp may not import webui (import layers). |
| Host the shared code in `waypoint/` | webui and mcp may not import waypoint; that package owns URI Sources and Targets. |
| Ship the change without the catalogue measurement | The nested-aware walker changes what `mt tools list` prints. The delta must be proven, not assumed. |

## Done when

- `pnpm --filter=@mt/core exec vitest run tests/tool-resolution.test.ts` exits 0.
- `grep -rn "function toolsOf\|function isTool" packages/cli/src packages/webui/server packages/mcp/src` prints nothing.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.
- The `pnpm tools` before/after diff is recorded and every added row is a nested-subflow tool.

## API-change gate

`@mt/core` gains public exports: `toolsOf`, `isTool`, `ToolMatch`, `listToolMatches`, `listToolNames`, `findTool`. CLAUDE.md requires a design under `docs/plans/` and explicit user approval before implementation. This document is the design. The user approved the change on 2026-12-13 and chose the nested-aware walker.
<!-- provenance: row=56fd02010001 -->
