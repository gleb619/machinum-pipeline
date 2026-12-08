# MCP screen (`api/mcp`, T381)

← [webui.md](../webui.md)

`GET /api/mcp` feeds the MCP screen (`components/src/views/McpView.vue`). The response lists the
surface the `@mt/mcp` server advertises. It never invokes a handler.

## Shape

```text
{ schemaVersion, server, transports, capabilities, methods,
  tools, resources, prompts, client, configured, configFiles, configWarnings }
```

- `server` — `{ name: 'mt-mcp', version, protocolVersion }`, matching `initialize`.
- `transports` — `[{ kind: 'stdio', command: 'mt mcp', description, default }]`. stdio is the only
  transport; the server has no HTTP listener.
- `capabilities` — `{ tools: true, resources: true, prompts: false }`, matching `initialize`.
- `methods` — one row per JSON-RPC method `server.ts` dispatches: `initialize`, `ping`,
  `tools/list`, `tools/call`, `resources/list`, `resources/read`.
- `tools` — `{ name, description, args: [{ name, type, required, description }] }`, the
  descriptors `tools/list` returns.
- `resources` — URI templates `resources/list` emits: `mt://pipeline/<path>`, `mt://run/<runId>`,
  `mt://book/<path>`, `mt://chapter/<path>?num=<n>[&lang=<code>]`, with MIME type.
- `prompts` — empty. The server advertises no prompts capability, so the screen shows the empty
  state instead of inventing a table.
- `client` — `{ path: 'claude_desktop_config.json', config }`. `config` is pretty-printed JSON
  that starts `mt mcp` with `MT_PROJECT_ROOT` set to the served project root.

## Why the backend does not import `@mt/mcp`

`tests/layers.arch.test.ts` limits `server/**` to `@mt/core`, `@mt/core/types.js`, `@mt/plugins`
and `@mt/router/standalone`. `server/utils/mcp-catalogue.ts` therefore mirrors the MCP surface as
static data, the same way `utils/waypoints.ts` mirrors `@mt/waypoint`.

`tests/api/mcp.test.ts` guards the mirror:

- tool names, descriptions, argument names, types and required flags equal `handleToolsList()`;
- every resource template prefix appears in `handlers/resources.ts`;
- `handleInitialize()` advertises no prompts capability, matching the empty `prompts` table.

## Configured state

`configured` is true only when one of `MCP_CONFIG_FILES` (`.mcp.json`, `.vscode/mcp.json`,
`.cursor/mcp.json`) parses and its `mcpServers` holds an entry that launches this server: a
`command` whose basename is `mt` or `mt-cli`, with `mcp` in `args`. `configFiles` names the
matching files. An empty config, a foreign server or broken JSON stays not configured.

`configWarnings` lists the config files that cannot be read or parsed, as `<file>: unreadable` or
`<file>: invalid JSON`. The message never echoes file contents.

Until a matching entry exists, the screen renders the disabled state (`mcp-disabled`): a "not
configured" badge and a notice pointing at the snippet. The tables still render, so the operator
can read the surface before wiring a client. The API reads only these three config files; it never
loads `mt.json`, a pipeline module, a run or a secret.
