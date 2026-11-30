# Agent API (T394)

Split out of [webui.md](../webui.md) (size gate).

`/api/agent/*` bridges the browser to an `AgentRuntime` (contract:
[plans/pi-agent-integration.md](../../plans/pi-agent-integration.md)). **On by default**: routes answer 403 only when `MT_AGENT_WEB=0` (or `false`); `=1` stays accepted. Sessions live in memory (`server/utils/agent-sessions.ts`), are disposed on idle (`MT_AGENT_IDLE_MS`, 10 min default) or `startBackend` close, and a prompt while one is running is a 409.

- `GET /api/agent/sessions` → `AgentSessionView[]` newest first (chat drawer history).
- `POST /api/agent/sessions` `{ cwd?, mode?: assist|book, model?, vaultName? }` → `{ id, mode, status }`.
- `POST /api/agent/sessions/:id/prompt` `{ text }` → session view; the turn runs in the background.
- `GET /api/agent/sessions/:id/events` — SSE of `AgentEvent` (`id:`, `event:`, `data:`), `Last-Event-ID` / `?lastEventId=` replay, `event: end` after `agent_end`, `: heartbeat` every 25 s (`MT_AGENT_SSE_HEARTBEAT_MS`).
- `POST /api/agent/sessions/:id/abort` — the stream then gets `agent_end` with `error: "aborted"`.

`setAgentRuntimeFactory()` injects a fake in tests; the default lazily calls `@mt/core`'s
`createAgentRuntime` (T391) and answers 503 while that export is missing.

The shell's entry point is the toolbar chat button → right drawer (`AgentChatPanel.vue`, `lib/agent-api.ts`):
one composer row with the `assist`/`book` mode picker on the left and the send button on the right, plus a
session-history view backed by the `GET` list. The endpoint/model come from the vault entry `agent`
(`MT_AGENT_VAULT` overrides the name); `docker/seed-agent-vault.sh` seeds it in the dev stack unless
`MT_AGENT_WEB=0`, and the vault file lives under `.mt/` or `$MT_HOME` (both gitignored).
