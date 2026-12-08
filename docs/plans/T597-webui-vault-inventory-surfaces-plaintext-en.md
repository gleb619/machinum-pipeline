# T597 — webui: Vault inventory surfaces plaintext entries and default-password warnings

## Keywords

Keywords: packages/webui/server/utils/secrets-references.ts, secrets-inventory.ts, findPlaintextKeys, DEFAULT_SECRET_WARNING, secretsCredentialsConfigured, VaultView.vue, SidebarRegistryPanel.vue

## Goal

`collectSecretReferences()` collects only `secrets:`, `vlt:` and `keepass:` refs. A vault entry
with a plaintext `apiKey` is invisible on the Vault screen, although the loader warns about it at
runtime. `DEFAULT_SECRET_WARNING` exists in `packages/core/src/secrets/paths.ts:44`, but the
inventory never emits it, so a store protected only by the built-in password looks safe.

The inventory must name plaintext fields (file and path only, never the value) and must warn when
no master key or password is configured.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Walk each vault file entry with `findPlaintextKeys()`; collect `{ file, path }` only.
- [ ] Add `plaintext: { file: string; path: string }[]` to `SecretsInventory`; keep the response schema at version 1 with an additive field.
- [ ] When neither `MT_SECRETS_PASSWORD(_FILE)` nor a project/user master key exists, add `DEFAULT_SECRET_WARNING` to `warnings`.
- [ ] Show plaintext locations and the default-password warning in `VaultView.vue` (`vault-warnings`) and the sidebar vault panel.
- [ ] Tests: a plaintext entry appears by name and path; a property test asserts that no vault value appears anywhere in the serialized inventory.

## Done when

- `pnpm --filter=@mt/webui exec vitest run tests/api/secrets.test.ts` exits 0 with the plaintext and warning cases.
- The serialized `/api/secrets` body never contains a plaintext secret value.
- `pnpm --filter=@mt/components exec vitest run src/views/VaultView.test.ts` exits 0.
<!-- provenance: row=0515c3e78054 -->
