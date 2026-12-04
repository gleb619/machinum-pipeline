# T381 — webui: MCP screen

## Keywords

Keywords: webui, sidebar, registry, stub follow-up

## Goal

Replace the MCP stub (T381) with the MCP surface: transports, exposed tools/resources/prompts and a client connection snippet.

## Time

Planned: 45m
Estimated: 45m

## Steps

- [ ] Add `GET /api/mcp` listing handlers without executing them.
- [ ] Render transports, capability tables and a copyable `claude_desktop_config.json` snippet.
- [ ] Show a disabled state when the MCP server is not configured.

## Done when

- The screen lists every advertised tool/resource/prompt and the snippet connects a client.
<!-- provenance: row=f91a8dfcff45 -->
