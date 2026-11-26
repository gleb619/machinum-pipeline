# T419 — agent: live verify webui chat + MCP agent tools vs ollama

## Keywords

Keywords: packages/webui/server/routes/api/agent, packages/mcp/src/handlers, AgentChatPanel

## Goal

Run mt serve MT_AGENT_WEB=1 and mt mcp live with deepseek-v4.1-flash:cloud; fix defects found.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m

Estimated: 22m30s

## Steps

- [x] Start `MT_AGENT_WEB=1 mt serve` (node CLI) and drive /api/agent/sessions + prompt + SSE events with curl against vault entry `agent` (ollama deepseek-v4.1-flash:cloud, http://localhost:11434/v1)
- [x] Drive the MCP server (`mt mcp`/stdio JSON-RPC) tools agent_init and agent_prompt live
- [x] Fix defects found (small, tested); record results in docs/plans/pi-agent-integration.md section 'Live verification'
- [x] Add/adjust unit tests for each fix

## Done when

- Both surfaces answer a real prompt incl. one mt_list tool call; results section written; related vitest green

## Results

Both surfaces answered a live prompt against local ollama `deepseek-v4.1-flash:cloud`
(`http://localhost:11434/v1`) with an `mt_list` tool call. Full transcript, the two
defects found and their fixes: [pi-agent-integration.md](pi-agent-integration.md)
§ *Live verification*.

### Defect 1 — the agent runtime dropped the assistant text after the first turn

The runtime mapped Pi's `message_update` to `AgentEvent` by reading a top-level
`delta`; Pi nests it under `assistantMessageEvent`
(`{ type: 'text_start' | 'text_delta' | 'text_end', contentIndex, delta?, content? }`),
and the `turn_end` fallback was dropped after the first turn. The webui chat lost
its final answer and `agent_prompt` returned an empty `text`.

Fix: `packages/core/src/agent/session.ts` tracks the streamed text per content
index, resets on `turn_start`/`message_start`, delivers `text_delta` pieces live,
back-fills a block sent without deltas (`text_end`), and falls back to the
`turn_end` message when the provider streams no text.
Tests: `packages/core/src/agent/session.test.ts` (tool-loop turns, `turn_end`
fallback, block without deltas).

### Defect 2 — `mt mcp` did not exist

The CLI answered `mt mcp — not yet implemented` (exit 1), so the MCP server with
`agent_init` / `agent_prompt` was unreachable from the CLI.

Fix: new `packages/cli/src/commands/mcp.ts` (lazy `import('@mt/mcp/server')`),
the `case 'mcp'` branch in `packages/cli/src/index.ts`, an `exports` map +
`tsconfig.build.json` for `@mt/mcp`, the `@mt/mcp` entry in the `mt` umbrella
build (`packages/mt/scripts/assemble.mjs`), and the CLI arch tests. Docs:
`docs/SKILL.md`, `docs/steering/mcp.md`, `docs/steering/structure.md`.

Tests: `packages/cli/tests/commands/mcp.test.ts` (drives the server over a
stream), `packages/cli/tests/{index,layers}.arch.test.ts` (lazy import, layering
exception).

### Gates

| Gate | Result |
|---|---|
| `pnpm typecheck` | green (26/26 turbo tasks) |
| `pnpm lint` (biome + md/mermaid + size + ownership) | green |
| `pnpm test` | green except pre-existing failures (below) |
| `pnpm ci:local` (wrkflw guard) | `RESULT=GREEN` |
| `pnpm build:bin` + `pnpm smoke:bin` | 17/17 `smoke OK` (case 16 = `mt mcp` over stdio) |
| `pnpm test:gpu` (`MT_OLLAMA_URL=http://borispc3.ai:7869/v1`) | 5/5 |

Pre-existing failures on `main`, not caused by this change:

- `packages/webui/tests/layers.arch.test.ts` — `@mt/core/types.js` is not in the
  allow-list of `packages/webui/server/routes/api/runs/[id]/inspect.ts` (tracked
  as T420 on the T418 branch).
- Load-dependent flakes under `turbo` parallelism — `@mt/core`
  `runner-crash-resume` (ENOENT on the atomic rename, passes alone, filed as
  T423), `@mt/webui` `runs-start-pipeline-id` + `ingest-register` (pass alone),
  `sample1-tutorial` `pipe09-llm-tools` 20 s timeout (known flake T365).
- `MT_ROUTER_TOKEN` / `MT_SERVE_TOKEN` exported in this environment make the
  webui and GPU suites answer 401 (known class T403); with them unset the GPU
  gate is 5/5 against both the local and the remote ollama.

<!-- provenance: row=25a1e84a5af5 -->
