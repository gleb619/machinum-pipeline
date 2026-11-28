# Core — agent layer (T391)

> Part of [the core steering doc](../core.md).

Path: `packages/core/src/agent/` — contract: [plans/pi-agent-integration.md](../../plans/pi-agent-integration.md).

The agent layer runs a **headless Pi session** over a project. It is a consumer of tool chains, not a
Tool step: nothing in `Runner` or the DSL knows about it. Consumers are `mt agent` (CLI), the MCP tools
`agent_init`/`agent_prompt`, and the webui `/api/agent/*` routes — all three share one runtime contract.

| File | Contents |
|---|---|
| `types.ts` | `AgentMode`, `AgentEvent`, `AgentRuntime`, `AgentRuntimeOptions`, `ResolvedAgentConfig`, the structural `Pi*` interfaces |
| `config.ts` | `resolveAgentConfig()`, `DEFAULT_AGENT_VAULT = 'agent'` |
| `prompt.ts` | `buildSystemPrompt(mode, cwd, config)`, `agentToolNames(mode)` |
| `tools.ts` | `MT_AGENT_TOOL_NAMES`, `createAgentTools()` (Pi `defineTool`), `runAgentTool()` (Pi-free dispatch) |
| `session.ts` | `createAgentRuntime()` (Pi seam), `loadPiModules()`, the `PiAgentRuntime` class |
| `operations.ts` | `mt_init` / `mt_run` / `mt_explain` / `mt_info` / `mt_list` implementations |

## Optional dependency, lazy import

Pi (`@mariozechner/pi-coding-agent`, `@mariozechner/pi-ai`) is an **optionalDependency** of
`@mt/core`. `agent/index.ts` imports only local modules, so `@mt/core` loads without Pi; `session.ts`
reaches Pi through dynamic `import()` inside `loadPiModules()`. A missing package throws an error naming
both packages (`pi-optional-deps.test.ts` guards the manifest).

The single-file Bun binary never bundles Pi (`/$bunfs` build) and cannot load it externally either:
Bun's compiled-binary resolver ignores package.json `exports`, which the Pi packages and their
transitive deps rely on. `loadPiModules()` answers a distinct message there ("unavailable in the
single-file mt binary … use the npm install") instead of an install hint that cannot be followed.
The agent therefore needs a Node CLI install (or the docker dev stack).

## Endpoint resolution (`config.ts`)

`resolveAgentConfig(options)` picks a vault entry and builds a plain `Model<'openai-completions'>`
object (no `@mariozechner` type import; `anthropic` maps to `anthropic-messages`). Vault only — the
agent does not read `mt.json settings.llm`.

1. Entry name: `options.vaultName` → `MT_AGENT_VAULT` → `agent`.
2. `loadVault(cwd, env)`; a missing entry throws `No vault entry "<name>" for the mt agent` + available
   names + the `mt vault add` fix. Names/paths only, never values.
3. Model: `options.model` → `MT_AGENT_MODEL` → `MT_LLM_MODEL` → `entry.defaultModel` → `entry.models[0]`
   → provider default (`ollama` → `deepseek-v4.1-flash:cloud`, …). A model outside `entry.models` is an error.
4. baseUrl: `entry.baseUrl` → `MT_OLLAMA_URL` (`ollama`) → `MT_ROUTER_URL`+`/v1` (`router`) → provider default.
5. Key: `apiKey` / `apiKeys[0]` ref resolved by the vault; absent ⇒ `dummyApiKey: true`.

Pi requires *some* provider credential even for keyless ollama; `createAgentRuntime` registers
`config.apiKey ?? 'mt-agent-placeholder-key'` on an in-memory `AuthStorage` (never written to disk).

## Runtime (`session.ts`)

```ts
createAgentRuntime(options, deps?) → AgentRuntime { prompt, abort, dispose }
```

- Creates a temp `agentDir`, `AuthStorage.inMemory()`, `SessionManager.inMemory()`, `customTools`
  from `createAgentTools()`, `systemPrompt` from `buildSystemPrompt()`.
- `book` mode sets `noTools: 'builtin'` (only `mt_*` tools); `assist` keeps Pi's built-in read/bash/
  edit/write tools. `thinkingLevel: 'off'`.
- Maps Pi session events → `AgentEvent`: `agent_start`, `message_update` → `text_delta`,
  `tool_execution_start|end` → `tool_start|tool_end`, `turn_end` (emit only the unstreamed tail),
  `agent_end` (incl. `error`). `finish()` makes `agent_end` idempotent; `prompt` rejects while a turn
  runs or after dispose. A throwing listener never aborts a turn.
- `deps` (`loadPi`, `resolveConfig`, `env`, `tmpRoot`) are the test seams: unit tests inject a fake Pi
  module, so the suite never needs Pi installed.

## Tools (`tools.ts`, `operations.ts`)

`mt_*` names are the whole custom-tool surface; TypeBox parameters, `execute` returns
`{ content: [{ type: 'text', text }], details: {} }`. `runAgentTool(name, args, ctx)` dispatches
without Pi, so operations are unit-testable. `operations.ts` reuses core APIs (`discoverPipelines`,
`buildExplanation`, `Runner`) — the agent never shell-outs to the CLI.

## Prompt (`prompt.ts`)

`buildSystemPrompt` states the project root, the vault entry/provider/model, the Exchange/DSL model and
the available `mt_*` tools. `book` adds "no filesystem, bash or editor access"; `assist` allows the
built-in tools. No secret ever enters the prompt (provider/model only).

## Tests

`config.test.ts` (entry/model/baseUrl precedence, missing-entry message), `session.test.ts` (event
mapping, mode options, abort/dispose, failure), `tools.test.ts` (specs, dispatch, unknown tool),
`tests/agent/exports.test.ts` (public API surface).
