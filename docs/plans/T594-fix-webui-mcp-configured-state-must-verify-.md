# T594 — fix(webui): MCP configured state must verify the machinum-pipeline server entry

## Keywords

Keywords: packages/webui/server/utils/mcp-catalogue.ts, configuredFiles, buildMcpSurface, tests/api/mcp.test.ts, McpView.vue, SidebarMcpPanel.vue, claude_desktop_config.json, mcpServers

## Goal

`buildMcpSurface()` marks a project as configured when any known client config file exists
(`configuredFiles()` → `existsSync`). A file containing `{}` counts as configured. The MCP screen
and the sidebar panel then claim the server is registered when it is not. The API test at
`packages/webui/tests/api/mcp.test.ts:125-133` locks this false positive in.

Read each config file. Accept the project as configured only when `mcpServers` holds an entry that
launches this server: command basename `mt` or `mt-cli`, and args containing `mcp`. Report a
malformed file as a warning, never as configured.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Add a config reader that parses each `MCP_CONFIG_FILES` entry and returns `{ servers, error }`.
- [ ] Set `configured` only when one parsed entry matches `mt|mt-cli` + `mcp`; keep `configFiles` as the matching files.
- [ ] Add `configWarnings: string[]` (malformed JSON, unreadable file) to `McpSurface`; do not echo file contents.
- [ ] Update `tests/api/mcp.test.ts`: `{}` → false, wrong server → false, `mt mcp` → true, broken JSON → false with a warning.
- [ ] Show `configWarnings` in `McpView.vue` and `SidebarMcpPanel.vue`; keep the existing configured/disabled test ids.

## Done when

- `pnpm --filter=@mt/webui exec vitest run tests/api/mcp.test.ts` exits 0 with the four state cases.
- `GET /api/mcp` on a project with an empty `claude_desktop_config.json` reports `configured: false`.
- `pnpm --filter=@mt/webui run typecheck` and `pnpm lint` exit 0.
<!-- provenance: row=dfeb156eb056 -->
