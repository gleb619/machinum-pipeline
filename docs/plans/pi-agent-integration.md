# T390 — Pi agent integration (Pi SDK + Ollama deepseek flash + bun compile)

Spike plan: verify Pi custom baseUrl model, tool calling, bun --compile.
Provenance: row=6b2667081a77. Keywords: pi-coding-agent, createAgentSession, ollama, bun compile.

## Dependencies

`@mariozechner/pi-coding-agent` + `@mariozechner/pi-ai` as `optionalDependencies` of
`@mt/core` (already added). Both ship ESM+types; `createAgentSession`,
`defineTool`/`ToolDefinition`, and `Model<TApi>` are the entry points we need.

## Layering

Pi lives at the agent layer: it is a *consumer* of tool chains (its built-in
read/bash/edit/write tools, plus `customTools` we register), not a Tool itself.
Wiring: an mt-side Tool (e.g. `agentTool`) builds a `Model<'openai-completions'>`
from the existing `LlmConfigLayer` resolution (`mt.json` / `MT_OLLAMA_URL` /
`MT_OLLAMA_MODEL`) and runs `createAgentSession` headless, collecting events via
`session.subscribe()` and the final assistant text from `turn_end`.

## Spike results

Verified 2026-11-25 on this worktree (node 22.20.0, bun 1.3.14, pi 0.73.1) against
local ollama `0.40.4` (`http://localhost:11434/v1`), model `deepseek-v4.1-flash:cloud`.
The GPU host (`http://borispc3.ai:7869/v1`, ollama 0.40.16) serves no cloud models, so
the local host ran the spike.

### 1. Custom baseUrl model — works, but an API key must resolve

pi-ai has no ollama preset (`getModel('ollama', …)` returns `undefined`), so a custom
`Model<'openai-completions'>` is required. `baseUrl` is the OpenAI-compatible root
(`/v1` included) and is used verbatim by the OpenAI client.

**An API key must resolve for the provider** — ollama ignores the value, but pi's
`streamSimple` path (the one `createAgentSession` uses) throws
`Error: No API key found for ollama.` when the provider has no credential. Supply a
dummy through `AuthStorage` (runtime override, nothing written to disk):

```ts
import { AuthStorage, SessionManager, createAgentSession, defineTool } from '@mariozechner/pi-coding-agent'
import { Type } from '@mariozechner/pi-ai'

const model = {
  id: 'deepseek-v4.1-flash:cloud',
  name: 'DeepSeek v4.1 Flash (ollama)',
  api: 'openai-completions',
  provider: 'ollama',
  baseUrl: process.env.MT_OLLAMA_URL ?? 'http://localhost:11434/v1',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 131072,
  maxTokens: 8192,
}

const authStorage = AuthStorage.inMemory()
authStorage.setRuntimeApiKey('ollama', 'ollama') // dummy: ollama ignores it, pi requires one

const { session } = await createAgentSession({
  model,
  authStorage,
  agentDir: tmpDir,
  sessionManager: SessionManager.inMemory(),
  noTools: 'builtin',
  customTools: [addNumbers],
  thinkingLevel: 'off',
})
```

### 2. Tool calling — works

Tool parameters are **TypeBox** schemas (`Type` is re-exported by pi-ai), not raw
JSON Schema: `defineTool({ name, label, description, parameters: Type.Object({…}),
execute })`, where `execute(toolCallId, params, signal, onUpdate, ctx)` returns
`{ content: [{ type: 'text', text }], details }`.

`noTools: 'builtin'` leaves the built-in read/bash/edit/write tools inactive while
custom tools stay enabled (`session.getActiveToolNames()` → `['add_numbers']`).

Observed for the prompt “Use the add_numbers tool to add 137 and 256”:

```text
TOOL_CALL   add_numbers {"a":137,"b":256}
TOOL_RESULT add_numbers [{"type":"text","text":"137 + 256 = 393"}]
final assistant: [{"type":"text","text":"393"}]
```

Session event names (what `session.subscribe()` delivers): `agent_start`, `turn_start`,
`message_start`, `message_update`, `message_end`, `tool_execution_start`,
`tool_execution_end`, `turn_end`, `agent_end`. `tool_call` / `tool_result` are
*extension hook* names, not session events. `turn_end` carries the assistant message;
its content is a typed block array (`toolCall` block, then `text` block).

### 3. `bun build --compile` — works, with two extra steps

`bun build --compile` of a script importing `createAgentSession` bundles **2928
modules** into a **106 MB** standalone binary that runs (tool call included).

Two obstacles, both in the pnpm layout:

1. **Missing optional peer.** `@mistralai/mistralai@2.7.0` (pulled in by pi-ai)
   declares `@opentelemetry/api` as an *optional* peer; pnpm does not install optional
   peers, so bundling fails with `Could not resolve: "@opentelemetry/api"`. Fix:
   add `@opentelemetry/api` as an optional dependency of `@mt/core` (one line) — a
   `bun --alias` stub is the alternative. **Not added in this task**: it only matters
   once Pi enters the `pnpm build:bin` graph (T397).
2. **`package.json` next to the binary.** Pi resolves its version and asset paths
   from the package dir of the executable, so the compiled binary aborts with
   `ENOENT: … open '<binary dir>/package.json'` unless pi's `package.json` is copied
   next to it (pi's own build does this in `copy-binary-assets`).

With both handled, the compiled binary performed the full tool call against ollama
(`TOOL_CALL add_numbers {"a":137,"b":256}` → `393`).

### Verdicts

- custom baseUrl model: **works** (custom `Model` object; a dummy provider key is required)
- tool calling: **works** (`customTools` + `noTools: 'builtin'`, TypeBox parameters)
- bun --compile: **works** after supplying `@opentelemetry/api` and pi's `package.json`
  next to the binary

### Chosen model-wiring approach

Reuse the existing `LlmConfigLayer` resolution from `packages/tools/src/core/llm-config.ts`
(`MT_OLLAMA_URL` / `MT_OLLAMA_MODEL` / `mt.json settings`) to build a custom
`Model<'openai-completions'>` at call time and hand it to `createAgentSession`.
Pi sessions run headless (subscribe for events, wait for `turn_end`), with mt
tools exposed as Pi `customTools` and Pi's built-in tools disabled
(`noTools: 'builtin'`) so filesystem/bash access stays under mt's control.

The agent layer must also inject the dummy provider key (`AuthStorage` runtime
override) for keyless endpoints, and keep the Pi import lazy so an install without
the optional dependencies still loads `@mt/core`.
<!-- provenance: row=6b2667081a77 -->
