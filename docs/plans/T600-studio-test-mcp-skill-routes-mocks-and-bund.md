# T600 — studio: test MCP/Skill route selection, app mocks, methods drift, and bundle freshness

## Keywords

Keywords: packages/components/src/App.test.ts, Sidebar.vue, panelBody, packages/webui/tests/api/mcp.test.ts, MCP_METHODS, packages/mcp/src/server.ts, packages/components/dist, mt serve

## Goal

The shell-level behaviour of the MCP, Skill and Vault screens is untested. A hash route that does
not set `panelBody` renders "No documents." instead of the panel. An app-level mock can miss a
response-shape change that the panel then renders as empty. `MCP_METHODS` has no drift guard
against the dispatcher in `packages/mcp/src/server.ts`. A stale `packages/components/dist`
bundle hides every new panel while the source tests pass.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Test that `#/mcp`, `#/skill` and `#/vault` set `panelBody` and render `sidebar-mcp-panel`, `sidebar-skill-panel` and `sidebar-vault-panel`.
- [ ] Add App-level `/api/mcp` and `/api/skill` mocks that assert the render of one known row each.
- [ ] Add a drift test that compares `MCP_METHODS` with the dispatch table in `packages/mcp/src/server.ts`, mirroring the tool-list drift test.
- [ ] Add a bundle-staleness check: compare the newest file under `packages/components/src` with `packages/components/dist/index.html`; warn in `pnpm lint`, fail in `pnpm ci:local`.
- [ ] Register any observed failure as a separate kanban row instead of widening this task.

## Done when

- `pnpm --filter=@mt/components exec vitest run src/App.test.ts src/shell/Sidebar.test.ts` exits 0 with the three route cases.
- `pnpm --filter=@mt/webui exec vitest run tests/api/mcp.test.ts` exits 0 with the methods drift case.
- `pnpm ci:local` exits 0 and the bundle check reports the build age.
<!-- provenance: row=b05496cebe74 -->
