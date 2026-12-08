# T595 — studio: MCP and Skill requests need timeout, offline tracking, and complete empty states

## Keywords

Keywords: packages/components/src/lib/mcp-api.ts, skill-api.ts, apiFetch, AbortSignal.timeout, McpView.vue, SkillView.vue, SidebarMcpPanel.vue, SidebarSkillPanel.vue, empty state

## Goal

`fetchMcpSurface()` and `fetchSkillSurface()` call `fetch` directly. They skip `apiFetch`, so a
network failure never raises the offline banner. They have no timeout, so a hung server leaves the
panel on "Loading…" forever. They have no sequence guard, so a slow response for a previous screen
can overwrite the current one.

The MCP sidebar lists transports, tools and resources but shows nothing when a section is empty.
Its copy promises a client snippet and a rendered document that the panel does not display.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [x] Route both clients through `apiFetch` and `AbortSignal.timeout(10_000)`; keep the current error text.
- [x] Guard each load with a request sequence number; ignore a stale response.
- [x] Reject a payload whose `schemaVersion` is not 1; show the error state instead of a blank panel.
- [x] Add a count and an empty label for each MCP section on `McpView.vue` and `SidebarMcpPanel.vue`.
- [x] Replace the sidebar copy that mentions a client snippet or a rendered document with the compact summary it really shows.
- [x] Tests: timeout, out-of-order responses, empty sections, malformed payload, offline banner.

## Done when

- `pnpm --filter=@mt/components exec vitest run src/views/McpView.test.ts src/views/SkillView.test.ts src/shell/SidebarMcpPanel.test.ts src/shell/SidebarSkillPanel.test.ts` exits 0.
- A stalled `/api/mcp` request ends in the error state after about 10 s, not in a permanent spinner.
- `pnpm lint:vue-watch` and `pnpm --filter=@mt/components run typecheck` exit 0.
<!-- provenance: row=745cf75bf0e9 -->
