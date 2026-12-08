# T598 — studio: Vault fetch timeout, refresh, and explicit empty state

## Keywords

Keywords: packages/components/src/lib/secrets-api.ts, VaultView.vue, SidebarRegistryPanel.vue, AbortSignal.timeout, vault-refresh, vault-empty, sidebar-vault-panel

## Goal

`fetchSecrets()` calls `fetch('/api/secrets')` with no timeout, no abort signal and no offline
tracking. A hung backend leaves `vault-loading` on screen forever. Neither the Vault screen nor the
sidebar vault panel has a refresh action after a failed load. A backend with zero keys renders a
card with no rows, so the user reads it as "empty" instead of "0 keys, store missing".

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Route `secrets-api.ts` through `apiFetch` and `AbortSignal.timeout(10_000)`.
- [ ] Add `vault-refresh` to `VaultView.vue` and `sidebar-vault-refresh` to the vault registry panel; reload on click.
- [ ] Render an explicit `0 keys` line and the store path for a backend with no keys.
- [ ] Keep the last good inventory when a refresh fails; show the error next to the retained rows.
- [ ] Tests: a hanging fetch ends in the error state, refresh keeps rows, an empty backend shows the empty line.

## Done when

- `pnpm --filter=@mt/components exec vitest run src/lib/secrets-api.test.ts src/views/VaultView.test.ts src/shell/SidebarRegistryPanel.test.ts` exits 0.
- A stalled `/api/secrets` request ends in the error state after about 10 s.
- `pnpm lint:vue-watch` and `pnpm --filter=@mt/components run typecheck` exit 0.
<!-- provenance: row=b4359d5a8de7 -->
